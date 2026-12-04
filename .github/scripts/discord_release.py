"""Posts a Jamo release to Discord through a webhook. Run by .github/workflows/discord.yml.
Reads the release from the environment (TAG, NAME, URL, BODY) and the webhook link from DISCORD_WEBHOOK."""
import json
import os
import re
import sys
import urllib.request

SITE = "https://jamolang.online"
LOGO = f"{SITE}/img/jamo_logo.png"
LIMIT = 1500


def tidy(notes):
    """Release notes in the shape Discord shows well: headings as bold lines, and cut short at a line end."""
    lines = [re.sub(r"^#{1,6}\s+(.*)$", r"**\1**", line.rstrip()) for line in notes.replace("\r\n", "\n").split("\n")]
    text = "\n".join(lines).strip()
    if len(text) > LIMIT:
        text = text[:LIMIT].rsplit("\n", 1)[0] + "\n..."
    return text


def message(tag, url, body):
    version = tag.lstrip("v")
    notes = tidy(body)
    return {
        "username": "Jamo",
        "avatar_url": LOGO,
        "embeds": [{
            "title": f"Jamo {version} is out!",
            "url": url,
            "description": f"{notes}\n\n**Download:** {SITE}/download.html\n**All the changes:** {url}",
            "color": 0xF2557F,
            "thumbnail": {"url": LOGO},
        }],
    }


def send(webhook, payload):
    request = urllib.request.Request(webhook, data=json.dumps(payload).encode("utf-8"),
                                     headers={"Content-Type": "application/json", "User-Agent": "jamo-release-poster"})
    with urllib.request.urlopen(request, timeout=30) as reply:
        return reply.status


def main():
    webhook = os.environ.get("DISCORD_WEBHOOK", "")
    if not webhook:
        print("No DISCORD_WEBHOOK secret, so nothing to post.")
        return
    tag, url = os.environ["TAG"], os.environ["URL"]
    status = send(webhook, message(tag, url, os.environ.get("BODY", "")))
    print(f"Posted {tag} to Discord ({status}).")
    if status >= 300:
        sys.exit(1)


if __name__ == "__main__":
    main()
