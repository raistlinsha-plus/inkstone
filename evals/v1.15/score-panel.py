"""Run the shipped region-compositing function in an isolated Chrome and score each actual result."""
from pathlib import Path
from PIL import Image
import numpy as np,sys,base64,json,subprocess,tempfile
from http.server import BaseHTTPRequestHandler, HTTPServer
import threading
root=Path(__file__).resolve().parents[2]
samples=Path(sys.argv[1]).resolve(); report=Path(sys.argv[2]); assets={}
script=subprocess.run([str(root/"node_modules/.bin/esbuild"), str(root/"src/assistant/imageRegion.ts"), "--format=iife", "--global-name=Region"], capture_output=True, check=True).stdout
for i in range(10):
 folder=samples/f'image-{i}'; run=json.loads((folder/'report.json').read_text())
 if not all(x['ok'] for x in run['outcomes']):continue
 source=folder/'create.png'; pic=np.array(Image.open(source).convert('RGB').resize((256,256)), dtype=np.int32)
 r,g,b=pic.transpose(2,0,1); y,x=np.where((g-r>35)&(g>50)&(b-r>20))
 if not len(x):continue
 # Box chosen from the unedited source only, as a user dragging around the circle would.
 box={'left':int(max(0,x.min()*100//256-3)),'top':int(max(0,y.min()*100//256-3)),'right':int(min(100,x.max()*100//256+4)),'bottom':int(min(100,y.max()*100//256+4))}
 assets[i]=(box,folder)
done=threading.Event()
class Handler(BaseHTTPRequestHandler):
 def log_message(self,*args):pass
 def do_GET(self):
  if self.path=='/':
   body=b'<script src="/script"></script><script>(async()=>{const cases='+json.dumps({k:v[0] for k,v in assets.items()}).encode()+b''';for(const [i,box] of Object.entries(cases)){const url=await Region.retainImageSurroundings('/original/'+i,'/edited/'+i,box); await fetch('/save/'+i,{method:'POST',body:url.split(',')[1]});}await fetch('/done',{method:'POST'});})()</script>'''; kind='text/html'
  elif self.path=='/script':body=script;kind='application/javascript'
  elif self.path.startswith(('/original/','/edited/')):
   _,mode,i=self.path.split('/'); body=(assets[int(i)][1]/('create.png' if mode=='original' else 'edit.png')).read_bytes();kind='image/png'
  else:self.send_error(404);return
  self.send_response(200);self.send_header('Content-Type',kind);self.end_headers();self.wfile.write(body)
 def do_POST(self):
  if self.path=='/done':done.set()
  elif self.path.startswith('/save/'):
   _,_,i=self.path.split('/');data=self.rfile.read(int(self.headers['Content-Length']));(assets[int(i)][1]/'protected.png').write_bytes(base64.b64decode(data,validate=True))
  else:self.send_error(404);return
  self.send_response(204);self.end_headers()
server=HTTPServer(('127.0.0.1',0),Handler)
th=threading.Thread(target=server.serve_forever,daemon=True);th.start()
with tempfile.TemporaryDirectory() as profile:
 browser=subprocess.Popen(['/Applications/Google Chrome.app/Contents/MacOS/Google Chrome','--headless','--disable-background-networking','--disable-component-update','--no-first-run','--no-default-browser-check','--disable-sync','--user-data-dir='+profile,'http://127.0.0.1:'+str(server.server_port)],stdout=subprocess.DEVNULL,stderr=subprocess.DEVNULL)
 try:assert done.wait(100),'browser compositor failed'
 finally:browser.terminate();browser.wait();server.shutdown()
rows=[]
for i in range(10):
 folder=samples/f'image-{i}';run=json.loads((folder/'report.json').read_text()); row={'sample':i,'model':run['model'],'outcomes':[{k:x[k] for k in ['mode','attempts','ok','ms']} for x in run['outcomes']]}
 if i in assets:
  for f,field in [('edit.png','raw'),('protected.png','protected')]:
   with tempfile.TemporaryDirectory() as temp:
    d=Path(temp);(d/'create.png').symlink_to(folder/'create.png');(d/'edit.png').symlink_to(folder/f)
    subprocess.run(['python3',str(root/'evals/v1.15/score-image.py'),d],stdout=subprocess.DEVNULL)
    row[field]=json.loads((d/'visual-report.json').read_text())
  row['region']=assets[i][0]
 rows.append(row)
print('created,edited,full raw,full protected',*[sum(r['outcomes'][n]['ok'] for r in rows) for n in [0,1]],*[sum(r.get(k,{}).get('passed',False) for r in rows) for k in ['raw','protected']])
report.write_text(json.dumps(rows,indent=2)+'\n')
