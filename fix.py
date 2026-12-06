from pathlib import Path
p=Path('backend/views.py')
s=p.read_text(encoding='utf8').replace('        prior =','        previous = w.state["free"].copy()\n        prior =').replace('            Event.objects.create','''            details["materialChanges"] = [
                dict(code=k,before=previous.get(k,0),after=n)
                for k,n in w.state["free"].items() if previous.get(k)!=n]
            Event.objects.create''')
p.write_text(s,encoding='utf8')
p=Path('web/app.js')
s=p.read_text(encoding='utf8').replace('3080','8000').replace('или npm start','')
p.write_text(s,encoding='utf8')
p=Path('web/analytics.js')
s=p.read_text(encoding='utf8').replace("get('scope').textContent = 'План", """document.querySelector('.trend a').href='/api/materials.csv?version='+revision;
    get('scope').textContent = 'План""")
p.write_text(s,encoding='utf8')
