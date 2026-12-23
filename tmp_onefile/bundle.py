"""onbi_walkthrough.html -> 그림·영상·글꼴이 모두 든 HTML 한 파일.  python3 bundle.py DOCS OUT"""
import re,sys,base64,glob,os,mimetypes
from pathlib import Path
D=Path(sys.argv[1]);OUT=Path(sys.argv[2]);h=(D/'onbi_walkthrough.html').read_text(encoding='utf8')
mt=lambda p:{'webp':'image/webp','ttf':'font/ttf','woff2':'font/woff2','mp4':'video/mp4','jpg':'image/jpeg','png':'image/png','svg':'image/svg+xml'}[p.rsplit('.',1)[1]]
b64=lambda p:base64.b64encode((D/p).read_bytes()).decode()
uri=lambda p:f'data:{mt(p)};base64,{b64(p)}'
missing=[]
# js 파일 안으로
def js(m):
    s=(D/m[1]).read_text(encoding='utf8');assert '</script' not in s.lower();return '<script>'+s+'</script>'
h=re.sub(r'<script src="(js/[^"]+)"></script>',js,h);assert '<script src' not in h
# 스크립트가 쓰는 파일(동적) 모으기 : ${..} 는 * 로 펼침
dyn=set();vids=[]
scripts=re.findall(r'<script>(.*?)</script>',h,re.S)
for s in scripts:
    s=re.sub(r'/\*.*?\*/','',s,flags=re.S)
    for r in re.findall(r'(?:img|video)/[\w\-.${}]+?\.(?:jpg|png|webp|mp4|webm|svg)',s):
        g=[os.path.relpath(x,D).replace(os.sep,'/') for x in glob.glob(str(D/re.sub(r'\$\{\w+\}','*',r)))]
        if not g: missing.append('JS '+r)
        dyn|=set(g)
def seg(t): # 스크립트가 아닌 부분만
    t=re.sub(r'<source src="[^"]+\.webm"[^>]*>','',t)
    def vsrc(m):
        p=m[2]
        if not (D/p).exists(): missing.append(p);return ''
        if p not in vids: vids.append(p)
        return m[1]+' data-v="'+p+'"'
    t=re.sub(r'(<(?:source|video)\b[^>]*?) src="(video/[^"]+)"',vsrc,t)
    t=t.replace('</video>','</video><script>__v()</script>')
    def at(m):
        p=m[2]
        if not (D/p).exists(): missing.append(p);return ''
        return f' {m[1]}="{uri(p)}"'
    t=re.sub(r' (src|poster|href)="((?:img|video)/[^"]+)"',at,t)
    def cu(m):
        p=m[1]
        if not (D/p).exists(): missing.append(p);return m[0]
        return f"url({uri(p)})"
    return re.sub(r'url\(["\']?((?:img|fonts)/[^)"\']+)["\']?\)',cu,t)
parts=re.split(r'(<script>.*?</script>|<!--.*?-->|<div class="notes">.*?</div>)',h,flags=re.S)
h=''.join(p if p.startswith(('<script>','<!--','<div class="notes">')) else seg(p) for p in parts)
data=[p for p in vids]+sorted(dyn-set(vids))
SHIM='''<div id="ldg" style="position:fixed;inset:0;z-index:999;background:#05080f;color:#8ea0bd;display:flex;align-items:center;justify-content:center;font:24px 'Malgun Gothic',sans-serif">ONBI 발표 자료를 여는 중입니다</div>
<script>/* 한 파일로 묶은 판: 그림·영상이 이 파일 안에 있고, 원래 경로 이름으로 꺼내 쓴다 */
(()=>{const M=window.__F={},B={};
window.__a=()=>{const s=document.currentScript.previousElementSibling,t=s.textContent;let u;if(Uint8Array.fromBase64)u=Uint8Array.fromBase64(t);else{const b=atob(t),n=b.length;u=new Uint8Array(n);for(let i=0;i<n;i++)u[i]=b.charCodeAt(i)}
 const x=M[s.dataset.f]=URL.createObjectURL(new Blob([u],{type:s.dataset.t}));B[x]=1;s.remove();document.currentScript.remove()};
window.__v=()=>{const c=document.currentScript,v=c.previousElementSibling,s=v.dataset.v?v:v.querySelector('[data-v]');if(s){s.src=M[s.dataset.v];if(s!==v)v.load()}c.remove()};
const sa=Element.prototype.setAttribute;Element.prototype.setAttribute=function(a,v){if(M[v]){v=M[v];if(this.getAttribute(a)===v)return}return sa.call(this,a,v)};
for(const C of [HTMLImageElement,HTMLMediaElement,HTMLSourceElement]){const d=Object.getOwnPropertyDescriptor(C.prototype,'src');Object.defineProperty(C.prototype,'src',{...d,set(v){d.set.call(this,M[v]||v)}})}
})();</script>
'''
blob=''.join(f'<script type="text/plain" data-f="{p}" data-t="{mt(p)}">{b64(p)}</script><script>__a()</script>\n' for p in data)
assert h.count('<body>')==1
h=h.replace('<body>','<body>\n'+SHIM+blob,1)
i=h.rindex('</body>');h=h[:i]+"<script>document.getElementById('ldg').remove()</script>\n"+h[i:]
h=h.replace('사진은 img/, 영상은 video/ 에 있다','사진·영상·글꼴은 모두 이 파일 안에 들어 있다')
OUT.write_bytes(h.encode('utf8'))
print('크기 %.1f MB'%(OUT.stat().st_size/1e6),'영상',len(vids),'동적',len(dyn),'\n없는 파일',missing)
left=re.findall(r'(?:src|href|poster)="(?!data:|#)[^"]{0,60}"|url\((?!data:|#|")[^)]{0,60}\)',re.sub(r'<script>.*?</script>','',h,flags=re.S));print('남은 외부',set(left))
