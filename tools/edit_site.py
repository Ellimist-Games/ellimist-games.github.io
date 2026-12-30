"""Edit the website's words in a browser. Started by "Edit Website.command".

It serves the docs folder to this computer only, makes the text on each page
clickable, and writes changed words back into the page's HTML. Only text between
tags can change, so the layout and code stay as they are.
"""
import html, json, os, re, secrets, subprocess, sys, tempfile, threading, urllib.request, webbrowser
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote, urlsplit

REPO = Path(__file__).resolve().parent.parent
DOCS = REPO / 'docs'
PORT = int(os.environ.get('EDIT_PORT', 8765))
QUIET = 'EDIT_QUIET' in os.environ  # tests: open no windows
TOKEN = secrets.token_hex(16)
LOCK = threading.Lock()

# Everything that is not text: comments, whole blocks that are never words on the page, and tags.
SKIP = re.compile(r'''<!--.*?-->|<(script|style|svg|iframe|textarea)\b.*?</\1\s*>|<(?:"[^"]*"|'[^']*'|[^'">])*>''', re.S | re.I)


def pages():
    found = [p for p in DOCS.rglob('index.html') if 'play' not in p.relative_to(DOCS).parts]
    return sorted(found, key=lambda p: (len(p.parts), str(p)))


def title(source):
    m = re.search(r'<title>(.*?)</title>', source, re.S)
    return html.unescape(m.group(1)).strip() if m else 'Page'


def tidy(text):
    return ' '.join(text.split())


def texts(source):
    """(start, end) of each piece of text in the body, without the spaces around it."""
    pos = re.search(r'<body\b[^>]*>', source).end()
    end = source.rindex('</body>')
    out = []
    while pos < end:
        m = SKIP.search(source, pos, end)
        stop = m.start() if m else end
        piece = source[pos:stop]
        if piece.strip():
            start = pos + len(piece) - len(piece.lstrip())
            out.append((start, start + len(piece.strip())))
        pos = m.end() if m else end
    return out


def editable(path):
    source = path.read_text(encoding='utf-8')
    out, last = [], 0
    for n, (a, b) in enumerate(texts(source)):
        out += [source[last:a], f'<span data-words="{n}">', source[a:b], '</span>']
        last = b
    out.append(source[last:])
    page = ''.join(out)
    here = path.relative_to(DOCS).as_posix()
    info = {'token': TOKEN, 'page': here,
            'pages': [[p.relative_to(DOCS).as_posix(), title(p.read_text(encoding='utf-8'))] for p in pages()]}
    data = json.dumps(info).replace('<', '\\u003c')
    script = f'<script>window.EDIT={data}</script><script src="/__edit/editor.js"></script>'
    i = page.rindex('</body>')
    return page[:i] + script + page[i:]


def save(page, changes):
    path = next((p for p in pages() if p.relative_to(DOCS).as_posix() == page), None)
    if not path:
        raise ValueError('That page was not found.')
    with LOCK:
        source = path.read_text(encoding='utf-8')
        spots = texts(source)
        edits = []
        for c in changes:
            n, new = int(c['n']), tidy(c['new'])
            if not new:
                raise ValueError('Text can’t be left empty. Type something, or undo with Command-Z.')
            if n >= len(spots) or tidy(html.unescape(source[slice(*spots[n])])) != tidy(c['old']):
                raise ValueError('This page changed since you opened it. Copy your new words, reload, and try again.')
            edits.append((*spots[n], html.escape(new, quote=False)))
        for a, b, new in sorted(edits, reverse=True):
            source = source[:a] + new + source[b:]
        fd, tmp = tempfile.mkstemp(dir=path.parent, prefix='.edit-')
        with os.fdopen(fd, 'w', encoding='utf-8', newline='') as f:
            f.write(source)
        os.chmod(tmp, 0o644)
        os.replace(tmp, path)


def git(*args):
    r = subprocess.run(['git', '-C', str(REPO), *args], capture_output=True, text=True)
    if r.returncode:
        raise ValueError('Git said: ' + (r.stderr or r.stdout).strip())
    return r.stdout.strip()


def publish():
    """Commit the changed pages, then open GitHub Desktop for the push."""
    with LOCK:
        if git('branch', '--show-current') != 'main':
            raise ValueError('In GitHub Desktop, switch Current Branch to main first.')
        files = [str(p.relative_to(REPO)) for p in pages()]
        changed = git('diff', '--name-only', 'HEAD', '--', *files).splitlines()
        if changed:
            git('commit', '-m', 'Edit website text', '--', *changed)
        elif git('rev-list', '--count', 'origin/main..main') == '0':
            return 'Nothing new to put online.'
    if not QUIET:
        # GitHub Desktop's own command opens it on this project, not whichever was used last.
        command = '/Applications/GitHub Desktop.app/Contents/Resources/app/static/github.sh'
        if not os.path.exists(command) or subprocess.run([command, 'open', str(REPO)]).returncode:
            subprocess.run(['open', '-a', 'GitHub Desktop'])
    return 'Almost there: click Push origin in GitHub Desktop.'


class Handler(SimpleHTTPRequestHandler):
    def ours(self):
        return self.headers.get('Host') in (f'localhost:{PORT}', f'127.0.0.1:{PORT}')

    def end_headers(self):
        self.send_header('Cache-Control', 'no-store')
        super().end_headers()

    def reply(self, code, body, kind):
        body = body.encode()
        self.send_response(code)
        self.send_header('Content-Type', kind + '; charset=utf-8')
        self.send_header('Content-Length', str(len(body)))
        self.end_headers()
        self.wfile.write(body)

    def do_GET(self):
        if not self.ours():
            return self.send_error(403)
        url = unquote(urlsplit(self.path).path)
        if url == '/__edit/ping':
            return self.reply(200, str(REPO), 'text/plain')
        if url == '/__edit/editor.js':
            return self.reply(200, (REPO / 'tools/editor.js').read_text(encoding='utf-8'), 'text/javascript')
        want = url.lstrip('/') + ('index.html' if url.endswith('/') else '')
        for p in pages():
            if p.relative_to(DOCS).as_posix() == want:
                return self.reply(200, editable(p), 'text/html')
        super().do_GET()

    def do_POST(self):
        if not self.ours() or self.headers.get('X-Edit-Token') != TOKEN:
            return self.send_error(403)
        try:
            data = json.loads(self.rfile.read(int(self.headers.get('Content-Length', 0))) or '{}')
            if self.path == '/__edit/save':
                save(data['page'], data['changes'])
                message = 'Saved on this Mac.'
            elif self.path == '/__edit/publish':
                message = publish()
            else:
                return self.send_error(404)
            self.reply(200, json.dumps({'message': message}), 'application/json')
        except (ValueError, KeyError, OSError) as e:
            self.reply(400, json.dumps({'message': str(e)}), 'application/json')

    def log_message(self, *args):
        pass


def main():
    address = f'http://localhost:{PORT}/'
    try:
        server = ThreadingHTTPServer(('127.0.0.1', PORT), partial(Handler, directory=str(DOCS)))
    except OSError:
        try:
            running = urllib.request.urlopen(address + '__edit/ping', timeout=3).read().decode()
        except OSError:
            running = ''
        if running == str(REPO):
            print('The editor is already open.')
            webbrowser.open(address)
            return
        sys.exit('Another program is using the editor’s port. Restart your Mac and try again.')
    print(f'\nYour website is open for editing at {address}\n\nKeep this window open while you edit. Close it when you are done.\n')
    if not QUIET:
        webbrowser.open(address)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass


if __name__ == '__main__':
    main()
