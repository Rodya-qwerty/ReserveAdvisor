from pathlib import Path
import json
p=Path("web/index.html")
s=p.read_text(encoding="utf8").replace('</head>','<link rel="stylesheet" href="motion.css"></head>')
s=s.replace('<button class="nav" data-tab="audit"', '<button class="nav" data-tab="forecast"><span class="nav-icon">↗</span> Прогноз</button><button class="nav" data-tab="audit"')
s=s.replace('<div id="requests"', '''<div class="page" id="forecast" hidden><section class="trend"><h2>План закупок</h2><label>Материал <select id="sku"></select></label><div id="curve"></div><p id="formula"></p><small>Линейный тренд по датам выездов UTC. Учитываем ожидающие заявки и свободный запас. Это сценарий по плану, а не история продаж.</small></section></div><div id="requests"''')
i=s.index('<div id="requests"')
j=s.rindex('</div>',0,s.index('<div class="page" id="forecast"'))
s=s[:j]+'''<section class="trend"><a href="/api/materials.csv" download>Скачать CSV ↓</a><h2>Потребность по дням</h2><p id="scope"></p><div id="daily"></div></section>'''+s[j:]
p.write_text(s.replace('<script src="app.js">','<script src="analytics.js"></script><script src="app.js">'),encoding="utf8")
p=Path('web/app.js')
s=p.read_text(encoding='utf8').replace("const labels={overview:","const labels={forecast:['Прогноз','План потребности в материалах'],overview:").replace('version = snapshot.version;', 'version = snapshot.version; loadTrends(version);').replace("headers: { 'Content-Type'", "headers: { 'X-CSRFToken': document.cookie.match(/csrftoken=([^;]+)/)?.[1] || '', 'Content-Type'")
p.write_text(s,encoding='utf8')
data=json.loads(Path('examples/demo.json').read_text())
data['requests']=[dict(id=f'D{i}',priority=1,departureAt=f'2026-12-{i:02d}T10:00:00Z',items=dict(CORD=i+2,ONT=8-i,ADAPTER=2+i%3)) for i in range(1,8)]
data['stock']=dict(CORD=43,ONT=29,ADAPTER=22)
Path('examples/trend.json').write_text(json.dumps(data,indent=2))
