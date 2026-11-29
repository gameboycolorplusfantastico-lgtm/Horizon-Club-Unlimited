import sys,os,re; sys.path.insert(0,os.path.dirname(os.path.abspath(__file__)))
from objlib import *
from PIL import Image, ImageDraw
import importlib.util
R='/home/claude/mk'
exec(open('/tmp/analise.py').read().split("START=")[0].split("R='/home/claude/mk'")[1].replace('\n','\n',1)) if False else None
def load_T():
    src=open('/tmp/analise.py').read(); i=src.index('T={'); j=src.index('START=')
    ns={}; exec(src[i:j],ns); return ns['T']
T=load_T()
START=re.compile(r'itimatu|goal|startline|^start$|start_line',re.I)
def avg_color(path):
    try:
        im=Image.open(path).convert('RGBA'); a=np.asarray(im).astype(float); w=a[...,3:4]/255.0
        return tuple(int(x) for x in ((a[...,:3]*w).sum((0,1))/max(w.sum(),1e-6)))
    except Exception: return (128,128,128)
def render(d,f,S=560,out=None):
    o=read_obj(f'{R}/{d}/{f}',f'{R}/{d}'); col={}
    for m,v in o['mats'].items():
        p=find_tex(f'{R}/{d}',(v.get('tex') or '')+'.png') if v.get('tex') else None
        col[m]=avg_color(p) if p else (130,130,130)
    chk={m for m,v in o['mats'].items() if v.get('tex') and (lambda p: p and is_checker(p))(find_tex(f'{R}/{d}',v['tex']+'.png'))}
    chk|={m for m,v in o['mats'].items() if START.search(v.get('tex') or '')}
    P=np.concatenate([t[1] for t in o['tris']]); mn=P.min(0); mx=P.max(0); sc=(S-20)/max(mx[0]-mn[0],mx[2]-mn[2])
    tp=lambda p:((p[0]-mn[0])*sc+10,(p[2]-mn[2])*sc+10)
    im=Image.new('RGB',(S,S),(20,24,32)); dr=ImageDraw.Draw(im)
    order=sorted(o['tris'],key=lambda t:t[1][:,1].mean())
    for t in order:
        n=np.cross(t[1][1]-t[1][0],t[1][2]-t[1][0]); fl=abs(n[1])/max(np.linalg.norm(n),1e-9)
        c=col.get(t[0],(130,130,130)); h=(t[1][:,1].mean()-mn[1])/max(mx[1]-mn[1],1e-6); k=0.55+0.45*h
        c=tuple(int(min(255,x*k*(1.0 if fl>0.5 else 0.6))) for x in c)
        dr.polygon([tp(p) for p in t[1]],fill=c)
    for t in o['tris']:
        if t[0] in chk:
            q=[tp(p) for p in t[1]]; cx=sum(x for x,y in q)/3; cy=sum(y for x,y in q)/3; dr.ellipse([cx-4,cy-4,cx+4,cy+4],outline=(255,0,0),width=2)
    dr.text((8,4),f'{d} size=({mx[0]-mn[0]:.0f},{mx[1]-mn[1]:.0f},{mx[2]-mn[2]:.0f})',fill=(255,255,0))
    return im
if __name__=='__main__':
    names=list(T)
    for g in range(0,len(names),4):
        sheet=Image.new('RGB',(1120,1120))
        for k,d in enumerate(names[g:g+4]): sheet.paste(render(d,T[d]),((k%2)*560,(k//2)*560))
        sheet.save(f'/tmp/shots/prev_{g//4}.png')
    print('ok')
