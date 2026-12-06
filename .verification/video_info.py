from pathlib import Path
import struct
p=Path(__file__).resolve().parents[1]/"Django"/"defense"/"Demo.webm"
raw=p.read_bytes()
def read(buf,pos,identifier=False):
    length=1
    while not(buf[pos] & (1<<(8-length))):
        length+=1
    value=int.from_bytes(buf[pos:pos+length],"big")
    if identifier: return value,length
    size=value^(1<<(7*length))
    return (None if size==(1<<(7*length))-1 else size),length
def enc(size):
    n=1
    while size>=(1<<(7*n))-1:n+=1
    return ((1<<(7*n))|size).to_bytes(n,"big")
def items(start,end):
    while start<end:
        ident,i=read(raw,start,True)
        size,j=read(raw,start+i)
        a=start+i+j;b=end if size is None else a+size
        yield ident,start,a,b
        start=b
segment=next(t for t in items(0,len(raw)) if t[0]==0x18538067)
parts=list(items(segment[2],segment[3]))
print("Segment elements",[(hex(x[0]),x[3]-x[2]) for x in parts[:10]])
scale=1000000
info=next(t for t in parts if t[0]==0x1549a966)
ic=list(items(info[2],info[3]))
for tag,_,a,b in ic:
    if tag==0x2ad7b1:scale=int.from_bytes(raw[a:b],"big")
end=0
clusters=[t for t in parts if t[0]==0x1f43b675]
for tag,_,a,b in clusters:
    origin=0
    for eid,_,x,y in items(a,b):
        if eid==0x1f43b675:clusters.append((eid,0,x,y))
        if eid==0xe7:origin=int.from_bytes(raw[x:y],"big")
        if eid==0xa3:
            _,n=read(raw,x);end=max(end,origin+int.from_bytes(raw[x+n:x+n+2],"big",signed=True))
duration=end+125
print("Duration approx",duration*scale/1e9)
assert 60 <= duration*scale/1e9 <= 120
if not any(t[0]==0x4489 for t in ic):
    assert read(raw,segment[1]+4)[0] is None
    assert not any(t[0] in (0x114d9b74,0x1c53bb6b) for t in parts)
    content=raw[info[2]:info[3]]+bytes.fromhex("448988")+struct.pack(">d",duration)
    p.write_bytes(raw[:info[1]]+bytes.fromhex("1549a966")+enc(len(content))+content+raw[info[3]:])
    print("Added finite playback duration")

