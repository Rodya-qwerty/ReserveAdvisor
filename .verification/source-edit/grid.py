import sys
from pathlib import Path
from PIL import Image,ImageDraw,ImageFont
base=Path(__file__).resolve().parent
def grid(start,end,step=1):
    times=list(range(start,end+1,step));w,h=400,250
    out=Image.new('RGB',(4*w,((len(times)+3)//4)*(h+22)),'#1c1523')
    d=ImageDraw.Draw(out);ft=ImageFont.truetype('C:/Windows/Fonts/arialbd.ttf',15)
    for i,t in enumerate(times):
        p=base/f'sec-{t+1:03}.jpg'
        if not p.exists():continue
        im=Image.open(p).resize((w,h));x=i%4*w;y=i//4*(h+22);out.paste(im,(x,y));d.text((x+5,y+h+2),f'{t} s',font=ft,fill='#ffbd78')
    out.save(base/f'grid-{start}.jpg',quality=88)
for s in sys.argv[1:]:grid(*map(int,s.split(',')))

