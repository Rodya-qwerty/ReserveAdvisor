import json
from django.conf import settings
from django.test import TestCase


class FileImport(TestCase):
    def post(self, route, **body):
        return self.client.post("/api/"+route, {"version":self.client.get("/api/version").json()["version"], **body}, content_type="application/json")

    def files(self, *names):
        return [{"name": name.split("/")[-1], "text": (settings.BASE/"examples"/name).read_text(encoding="utf-8-sig")} for name in names]

    def test_supported_files_match_both_reference_exports(self):
        expected = lambda name: json.loads((settings.BASE/"examples"/name).read_text(encoding="utf8"))
        for names in [("demo.json",),("import/all.csv",),("import/all.txt",),("import/fields.txt",),("import/orders.txt","import/warehouse.csv")]:
            with self.subTest(names=names):
                result = self.post("import/preview", files=self.files(*names))
                self.assertEqual(result.status_code,200, result.content)
                data = result.json()
                self.assertEqual((data["requests"],data["materials"],data["reserved"]),(4,3,3))
                self.assertEqual(self.post("import",data=data["data"]).status_code,200)
                self.assertEqual(self.client.get("/api/export").json(),expected("expected_before_cancel.json"))
                self.assertEqual(self.post("reservations/cancel",id="R101").status_code,200)
                self.assertEqual(self.client.get("/api/export").json(),expected("expected_after_cancel_R101.json"))

    def test_invalid_files_leave_active_workspace_unchanged(self):
        old = self.client.get("/api/workspace").json()
        for text in ["код;остаток;stock\nA;1;2", "код;остаток\nA;-1",
                     "код;остаток\nA;3\nA;4", "данные\nнет колонок",
                     "код;заявка;приоритет;количество\nOTHER;R;2;3"]:
            r = self.post("import/preview",files=[{"name":"list.txt","text":text}])
            self.assertEqual(r.status_code,422)
            self.assertTrue(r.json()["error"])
            self.assertEqual(self.client.get("/api/workspace").json(), old)

    def test_mix_json_rows_and_csv_with_quoted_fields(self):
        files = [{"name":"requests.json","text":json.dumps([dict(sku="A,01",request_id="007",prio=1,qty=2)])},
                 {"name":"stock.csv","text":'sku,on_hand,extra\n"A,01",3,"memo, text"'}]
        p = self.post("import/preview",files=files).json()
        self.assertEqual(p["reserved"],1)
        self.assertEqual(p["data"]["requests"][0]["id"],"007")
        self.assertTrue(any("пропущено" in x for x in p["sources"][1]["fields"]))
        self.assertEqual(self.client.get("/api/version").json(),{"version":1})

    def test_late_confirmation_cannot_replace_newer_workspace(self):
        proposed = self.post("import/preview",files=self.files("demo.json")).json()
        self.post("reservations/cancel",id="R101")
        current = self.client.get("/api/workspace").json()
        self.assertEqual(self.post("import",version=1,data=proposed["data"]).status_code,409)
        self.assertEqual(self.client.get("/api/workspace").json(),current)

    def test_bad_second_file_rejects_entire_batch(self):
        saved = self.client.get("/api/workspace").json()
        valid = self.files("import/warehouse.csv")
        invalid = {"name":"orders.txt","text":"артикул|заявка|приоритет|количество\nMISSING|R5|2|1"}
        answer = self.post("import/preview",files=[*valid,invalid])
        self.assertEqual(answer.status_code,422)
        self.assertIn("MISSING",answer.json()["error"])
        self.assertEqual(self.client.get("/api/workspace").json(),saved)
