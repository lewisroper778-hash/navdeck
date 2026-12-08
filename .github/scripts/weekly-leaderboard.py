# Posts the NAVDECK weekly leaderboard to Discord. The leaderboard comes from the NAVDECK Google script
# (EFB_GDRIVE_URL, ?board=1); it is posted to the live channel, or the journey log channel when there is none.
# Neither link is ever printed.
import json, os, re, sys, urllib.request

board_url = os.environ.get("DRIVE_URL", "").strip()
hook = (os.environ.get("LIVE_HOOK", "").strip() or os.environ.get("LOG_HOOK", "").strip())
if not re.match(r"^https://script\.google\.com/macros/s/[\w-]+/exec$", board_url):
    print("::notice::EFB_GDRIVE_URL is not set: no leaderboard to post."); sys.exit(0)
if not re.match(r"^https://(ptb\.|canary\.)?(discord|discordapp)\.com/api/webhooks/\d+/[\w-]+$", hook):
    print("::notice::No Discord webhook for the leaderboard."); sys.exit(0)

with urllib.request.urlopen(board_url + "?board=1", timeout=60) as r:
    board = json.loads(r.read().decode())
if not board.get("ok"):
    print("::error::The Google script did not return the leaderboard. Is the V2 script deployed?"); sys.exit(1)

week = board.get("week") or []
medals = ["🥇", "🥈", "🥉"]
lines = []
for i, p in enumerate(week[:10]):
    pos = medals[i] if i < 3 else f"`{i + 1}.`"
    avg = f"{p['avgRate']} fpm avg" if p.get("avgRate") is not None else "no landings"
    lines.append(f"{pos} **{p['pilot']}**: {p['hours']} h, {p['sectors']} sector{'s' if p['sectors'] != 1 else ''}, {avg}")
smooth = board.get("smoothest")
description = "\n".join(lines) if lines else "No flights were closed this week. Time to fly!"
fields = []
if smooth:
    fields.append({"name": "🧈 Smoothest landing", "value": f"**{smooth['rate']} fpm** by {smooth['pilot']}\n{smooth.get('flightNo', '')} {smooth.get('dep', '')}-{smooth.get('arr', '')} {smooth.get('type', '')}".strip(), "inline": True})
if week:
    top_hours = max(week, key=lambda p: p.get("hours") or 0)
    fields.append({"name": "⏱ Most hours", "value": f"**{top_hours['hours']} h** by {top_hours['pilot']}", "inline": True})
    butter = max(week, key=lambda p: p.get("butter") or 0)
    if butter.get("butter"):
        fields.append({"name": "⭐ Most butter landings", "value": f"**{butter['butter']}** by {butter['pilot']}", "inline": True})
fields.append({"name": "This week", "value": f"{board.get('weekFlights', 0)} flights by {len(week)} pilot{'s' if len(week) != 1 else ''}", "inline": False})

payload = {
    "username": "NAVDECK Leaderboard",
    "allowed_mentions": {"parse": []},
    "embeds": [{"title": "NAVDECK weekly leaderboard", "description": description, "color": 0xE8C766, "fields": fields,
                "footer": {"text": "Last 7 days · full leaderboard on the Pilot page in NAVDECK EFB"}}],
}
req = urllib.request.Request(hook + "?wait=true", data=json.dumps(payload).encode(), headers={"Content-Type": "application/json", "User-Agent": "NAVDECK-EFB"}, method="POST")
try:
    with urllib.request.urlopen(req, timeout=30):
        pass
    print(f"Posted the weekly leaderboard ({len(week)} pilots).")
except urllib.error.HTTPError as e:
    print(f"::error::Discord did not accept the post (HTTP {e.code})."); sys.exit(1)
