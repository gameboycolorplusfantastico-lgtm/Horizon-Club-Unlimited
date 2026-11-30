import xml.etree.ElementTree as ET, numpy as np, re
NS={'c':'http://www.collada.org/2005/11/COLLADASchema'}
def T(n): return '{%s}%s'%(NS['c'],n)
def floats(e): return np.array(e.text.split(),dtype=float) if e is not None and e.text else np.zeros(0)
def read_dae(path):
    r=ET.parse(path).getroot(); out={}
    # nodes
    nodes={}
    def walk(n,parent):
        nid=n.get('id'); name=n.get('name') or nid; m=np.eye(4); mt=n.find(T('matrix'))
        if mt is not None: m=floats(mt).reshape(4,4)
        nodes[nid]={'id':nid,'name':name,'sid':n.get('sid'),'parent':parent,'M':m,'type':n.get('type'),'inst_geo':[g.get('url')[1:] for g in n.findall(T('instance_geometry'))],'inst_ctl':[g.get('url')[1:] for g in n.findall(T('instance_controller'))]}
        for c in n.findall(T('node')): walk(c,nid)
    for vs in r.iter(T('visual_scene')):
        for n in vs.findall(T('node')): walk(n,None)
    out['nodes']=nodes
    geos={}
    for g in r.iter(T('geometry')):
        mesh=g.find(T('mesh')); src={s.get('id'):s for s in mesh.findall(T('source'))}
        vtx=mesh.find(T('vertices')); vin={i.get('semantic'):i.get('source')[1:] for i in vtx.findall(T('input'))}
        prims=[]
        for pt in list(mesh.findall(T('triangles')))+list(mesh.findall(T('polylist'))):
            ins=pt.findall(T('input')); off={}
            for i in ins: off[i.get('semantic')]=(int(i.get('offset')),i.get('source')[1:])
            stride=max(o for o,_ in off.values())+1
            p=np.array(pt.find(T('p')).text.split(),dtype=np.int64).reshape(-1,stride)
            if pt.tag==T('polylist'):
                vc=np.array(pt.find(T('vcount')).text.split(),dtype=int); assert (vc==3).all(), 'poly nao triangulo'
            def get(sem):
                o,sid=off[sem]
                if sem=='VERTEX': sid=vin['POSITION']
                s=src[sid]; acc=s.find(T('technique_common')).find(T('accessor')); n=int(acc.get('stride')); a=floats(s.find(T('float_array'))).reshape(-1,n); return a[p[:,o]],p[:,o]
            P,pidx=get('VERTEX'); item={'mat':pt.get('material'),'P':P,'vidx':pidx}
            if 'NORMAL' in off: item['N']=get('NORMAL')[0]
            if 'TEXCOORD' in off: item['UV']=get('TEXCOORD')[0]
            prims.append(item)
        geos[g.get('id')]=prims
    out['geos']=geos
    ctl={}
    for c in r.iter(T('controller')):
        sk=c.find(T('skin')); src={s.get('id'):s for s in sk.findall(T('source'))}
        bsm=floats(sk.find(T('bind_shape_matrix'))).reshape(4,4)
        j=sk.find(T('joints')); ji={i.get('semantic'):i.get('source')[1:] for i in j.findall(T('input'))}
        names=(src[ji['JOINT']].find(T('Name_array')) if src[ji['JOINT']].find(T('Name_array')) is not None else src[ji['JOINT']].find(T('IDREF_array'))).text.split()
        ibm=floats(src[ji['INV_BIND_MATRIX']].find(T('float_array'))).reshape(-1,4,4)
        vw=sk.find(T('vertex_weights')); wi={i.get('semantic'):(int(i.get('offset')),i.get('source')[1:]) for i in vw.findall(T('input'))}
        W=floats(src[wi['WEIGHT'][1]].find(T('float_array')))
        vc=np.array(vw.find(T('vcount')).text.split(),dtype=int); v=np.array(vw.find(T('v')).text.split(),dtype=np.int64).reshape(-1,2)
        ctl[c.get('id')]={'skin':sk.get('source')[1:],'bsm':bsm,'joints':names,'ibm':ibm,'vc':vc,'v':v,'W':W,'jo':wi['JOINT'][0],'wo':wi['WEIGHT'][0]}
    out['ctl']=ctl
    mats={}
    for m in r.iter(T('material')):
        e=m.find(T('instance_effect')).get('url')[1:]; mats[m.get('id')]={'name':m.get('name'),'effect':e}
    eff={}
    for e in r.iter(T('effect')):
        tex=None
        for t in e.iter(T('texture')): tex=t.get('texture')
        eff[e.get('id')]=tex
    imgs={i.get('id'):(i.find(T('init_from')).text) for i in r.iter(T('image'))}
    out['mats']=mats; out['eff']=eff; out['imgs']=imgs
    return out
