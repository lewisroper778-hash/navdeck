# Sends a small test PDF to the NAVDECK Google Drive script, once for each folder, and prints what the script answered.
# The script link comes from the EFB_GDRIVE_URL secret and is never printed.
import base64, datetime, json, os, re, sys, urllib.request

url = os.environ.get("DRIVE_URL", "").strip()
if not re.match(r"^https://script\.google\.com/macros/s/[\w-]+/exec$", url):
    print("::error::EFB_GDRIVE_URL is not set or is not an Apps Script web app link.")
    sys.exit(1)

def pdf(lines):
    text = "BT /F1 20 Tf 60 760 Td " + " ".join(f"({l.replace('(', '[').replace(')', ']')}) Tj 0 -30 Td" for l in lines) + " ET"
    objs = [
        "<< /Type /Catalog /Pages 2 0 R >>",
        "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
        "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 842 595] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
        f"<< /Length {len(text)} >>\nstream\n{text}\nendstream",
        "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    ]
    out, offsets = "%PDF-1.4\n", []
    for i, o in enumerate(objs, 1):
        offsets.append(len(out))
        out += f"{i} 0 obj\n{o}\nendobj\n"
    xref = len(out)
    out += f"xref\n0 {len(objs) + 1}\n0000000000 65535 f \n" + "".join(f"{o:010d} 00000 n \n" for o in offsets)
    out += f"trailer\n<< /Size {len(objs) + 1} /Root 1 0 R >>\nstartxref\n{xref}\n%%EOF\n"
    return out.encode("latin-1")

now = datetime.datetime.now(datetime.timezone.utc)
stamp = now.strftime("%Y-%m-%d %H%M")
tests = [
    ("flight", f"TEST/{now:%Y}/{stamp} TEST UPLOAD journey log.pdf", "NAVDECK EFB test journey log"),
    ("safety", f"{now:%Y}/{stamp} TEST UPLOAD safety report.pdf", "NAVDECK EFB test safety report"),
]
failed = False
for folder, path, title in tests:
    body = json.dumps({
        "app": "NAVDECK EFB", "folder": folder, "path": path,
        "description": "Test upload from the NAVDECK EFB build. Safe to delete.",
        "pdf": base64.b64encode(pdf([title, f"Sent {now:%d %b %Y %H:%M} UTC", "If you can read this, uploads work.", "This test file can be deleted."])).decode(),
    }).encode()
    req = urllib.request.Request(url, data=body, headers={"Content-Type": "application/json"}, method="POST")
    try:
        with urllib.request.urlopen(req, timeout=60) as r:
            answer = json.loads(r.read().decode() or "{}")
    except Exception as e:
        answer = {"ok": False, "error": f"no answer ({type(e).__name__})"}
    name = "flight reports" if folder == "flight" else "safety reports"
    if answer.get("ok"):
        print(f"OK    {name} folder: saved '{path}' -> {answer.get('url', '')}")
    else:
        failed = True
        print(f"FAIL  {name} folder: {answer.get('error', 'unknown error')}")
sys.exit(1 if failed else 0)
