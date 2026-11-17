from pathlib import Path
import subprocess,array,math,json,hashlib,wave
import argparse
parser=argparse.ArgumentParser(description='Prepare private machine SFX; requires ffmpeg, keeps input files unchanged.')
parser.add_argument('--spin',type=Path,required=True)
parser.add_argument('--coin',type=Path,required=True)
parser.add_argument('--out',type=Path,default=Path('.local/audio-sfx-281'))
args=parser.parse_args()
root=args.out;root.mkdir(parents=True,exist_ok=True);out=[]
for name,file,start,end,peak,loop in [
 ('spin-loop',args.spin,2.9,4.9,-9,True),
 ('coin',args.coin,0.314,0.494,-12,False)]:
 src=file
 raw=subprocess.check_output(['ffmpeg','-v','error','-i',str(src),'-f','f32le','-ac','1','-ar','44100','-'])
 a=list(array.array('f',raw))[round(start*44100):round(end*44100)]
 if loop:
  n=round(.025*44100)
  cross=[a[-n+i]*(1-i/(n-1))+a[i]*(i/(n-1)) for i in range(n)]
  a=a[n:-n]+cross
 else:
  n=round(.005*44100);m=round(.025*44100)
  for i in range(n):a[i]*=i/(n-1)
  for i in range(m):a[-m+i]*=1-i/(m-1)
 scale=10**(peak/20)/max(abs(v) for v in a)
 pcm=array.array('h',[round(v*scale*32767) for v in a]);dst=root/(name+'.wav')
 with wave.open(str(dst),'wb') as w:w.setnchannels(1);w.setsampwidth(2);w.setframerate(44100);w.writeframes(pcm.tobytes())
 sha=lambda p:hashlib.sha256(p.read_bytes()).hexdigest()
 out.append({'name':name,'source':src.name,'sourceSha256':sha(src),'start':start,'end':end,'loopCrossfadeMs':25 if loop else 0,'fadeInMs':0 if loop else 5,'fadeOutMs':0 if loop else 25,'duration':len(a)/44100,'sampleRate':44100,'channels':1,'peakDbFS':peak,'rmsDbFS':20*math.log10(math.sqrt(sum((v/32768)**2 for v in pcm)/len(pcm))),'sha256':sha(dst),'bytes':dst.stat().st_size})
(root/'manifest.json').write_text(json.dumps(out,ensure_ascii=False,indent=2)+'\n')
print(json.dumps(out,ensure_ascii=False,indent=2))
