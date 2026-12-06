from pathlib import Path
from PIL import Image,ImageDraw,ImageFont
import sys
base=Path(__file__).resolve().parent
frames=sorted(base.glob('frame-*.jpg'))
for group in range((len(frames)+15)//16):
    ff=frames[group*16:group*16+16]
    w,h=420,264
    sheet=Image.new('RGB',(w*4,(h+28)*((len(ff)+3)//4)), '#16101f')
    d=ImageDraw.Draw(sheet)
    for i,f in enumerate(ff):
        x=i%4*w;y=i//4*(h+28);t=(int(f.stem.split('-')[-1])-1)*6
        try:
            im=Image.open(f);sheet.paste(im,(x,y))
        except:continue
        d.text((x+8,y+h+3),f'{t//60:02}:{t%60:02}  /  {t}s',font=ImageFont.truetype('C:/Windows/Fonts/arialbd.ttf',17),fill='#ffb473')
    sheet.save(base/f'overview-{group}.jpg',quality=89)

