"""Edit the website's words in a browser. Started by "Edit Website.command".

It serves the docs folder to this computer only. The page sends back a list of
steps (new words, delete, copy, move) and they are replayed on the page's HTML,
so everything that was not touched stays exactly as it was written.
"""
import copy, hashlib, html, json, os, re, secrets, subprocess, sys, tempfile, threading, urllib.request, webbrowser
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
BASES = {}  # each version of a page that was opened, so its steps can be replayed on it

# The first two come with the website; the others are on nearly every computer.
FONTS = {
    'Alegreya': 'Alegreya,Georgia,serif', 'Cinzel': 'Cinzel,Georgia,serif', 'Georgia': 'Georgia,serif',
    'Times New Roman': "'Times New Roman',Times,serif", 'Arial': 'Arial,Helvetica,sans-serif',
    'Verdana': 'Verdana,Geneva,sans-serif', 'Trebuchet': "'Trebuchet MS',Verdana,sans-serif",
    'Impact': "Impact,'Arial Narrow',sans-serif", 'Typewriter': "'Courier New',Courier,monospace",
}
VOID = {'area', 'br', 'col', 'embed', 'hr', 'img', 'input', 'link', 'meta', 'source', 'track', 'wbr'}

# Everything that is not text: comments, whole blocks that are never words on the page, and tags.
SKIP = re.compile(r'''<!--.*?-->|<(script|style|svg|iframe|textarea)\b.*?</\1\s*>|<(?:"[^"]*"|'[^']*'|[^'">])*>''', re.S | re.I)


def pages():
    found = [p for p in DOCS.rglob('index.html') if 'play' not in p.relative_to(DOCS).parts]
    return sorted(found, key=lambda p: (len(p.parts), str(p)))


def title(source):
    m = re.search(r'<title>(.*?)</title>', source, re.S)
    return html.unescape(m.group(1)).strip() if m else 'Page'


def style_of(look):
    """The CSS for one styled run of words. Sizes are relative, so they still shrink on phones."""
    css = []
    if 'font' in look:
        css.append('font-family:' + FONTS[look['font']])
    if 'size' in look:
        size = int(look['size'])
        if not 30 <= size <= 400:
            raise ValueError('That text size is out of range.')
        css.append(f'font-size:{size / 100:g}em')
    if 'bold' in look:
        css.append('font-weight:' + ('800' if look['bold'] else '400'))
    if 'italic' in look:
        css.append('font-style:' + ('italic' if look['italic'] else 'normal'))
    if look.get('underline'):
        css.append('text-decoration:underline')
    if 'color' in look:
        if not re.fullmatch('#[0-9a-f]{6}', look['color']):
            raise ValueError('That color was not understood.')
        css.append('color:' + look['color'])
    return ';'.join(css)


def look_of(tag):
    """The reverse of style_of, or None for a span that this editor did not write."""
    m = re.fullmatch(r'<span style="([^"]*)">', tag)
    if not m:
        return None
    look = {}
    try:
        for part in m.group(1).split(';'):
            name, value = part.split(':')
            if name == 'font-family':
                look['font'] = next(k for k, v in FONTS.items() if v == value)
            elif name == 'font-size':
                look['size'] = round(float(value[:-2]) * 100)
            elif name == 'font-weight':
                look['bold'] = value == '800'
            elif name == 'font-style':
                look['italic'] = value == 'italic'
            elif name == 'text-decoration':
                look['underline'] = True
            elif name == 'color':
                look['color'] = value
        return look if style_of(look) == m.group(1) else None
    except (ValueError, StopIteration):
        return None


class Raw:
    """Source that is copied through as it is. `text` is False for tags and comments."""
    def __init__(self, source, text=False):
        self.source, self.text = source, text

    def write(self, marks):
        return self.source

    def blank(self):
        return self.text and not self.source.strip()


class Words:
    """One stretch of text that is edited as a unit: runs of [text, look]."""
    def __init__(self, kids):
        self.source = ''.join(k.write(False) for k in kids)
        self.lead = re.match(r'\s*', self.source).group()
        self.trail = re.search(r'\s*$', self.source).group()
        self.runs = clean([[html.unescape(k.source), {}] if isinstance(k, Raw) else
                           [html.unescape(k.kids[0].source), look_of(k.open)] for k in kids])
        self.changed = False

    def write(self, marks):
        if not marks and not self.changed:
            return self.source
        out = []
        for text, look in self.runs:
            text = html.escape(text, quote=False)
            if look:
                mark = f' data-look="{html.escape(json.dumps(look))}"' if marks else ''
                text = f'<span{mark} style="{style_of(look)}">{text}</span>'
            out.append(text)
        body = ''.join(out)
        return self.lead + (f'<span data-words="{self.id}">{body}</span>' if marks else body) + self.trail


class Element:
    def __init__(self, tag, name):
        self.open, self.name, self.kids, self.close = tag, name, [], ''

    def write(self, marks):
        tag = self.open
        if marks and self.name:
            cut = 1 + len(self.name)
            tag = f'{tag[:cut]} data-e="{self.id}"{tag[cut:]}'
        return tag + ''.join(k.write(marks) for k in self.kids) + self.close


def clean(runs):
    """Single spaces, none at the ends, and neighbours with the same look joined."""
    out = []
    for text, look in runs:
        text = re.sub(r'\s+', ' ', text)
        if not out or out[-1][0].endswith(' '):
            text = text.lstrip(' ')
        if not text:
            continue
        if out and out[-1][1] == look:
            out[-1][0] += text
        else:
            out.append([text, look])
    while out and not out[-1][0].rstrip(' '):
        out.pop()
    if out:
        out[-1][0] = out[-1][0].rstrip(' ')
    return out


class Page:
    """A page's body as a tree that writes itself back out unchanged, plus the steps that change it."""
    def __init__(self, source):
        start = re.search(r'<body\b[^>]*>', source).end()
        end = source.rindex('</body>')
        self.head, self.tail = source[:start], source[end:]
        self.root = Element('', '')
        stack, pos = [self.root], start
        for m in SKIP.finditer(source, start, end):
            if m.start() > pos:
                stack[-1].kids.append(Raw(source[pos:m.start()], True))
            pos, tag = m.end(), m.group()
            name = re.match(r'</?([a-zA-Z][\w-]*)', tag)
            if not name or m.group(1) or name.group(1).lower() in VOID or tag.endswith('/>'):
                stack[-1].kids.append(Raw(tag))
            elif tag.startswith('</'):
                if len(stack) < 2 or stack[-1].name.lower() != name.group(1).lower():
                    raise ValueError(f'This page’s code has a {tag} in the wrong place, so it can’t be edited here.')
                stack.pop().close = tag
            else:
                e = Element(tag, name.group(1))
                stack[-1].kids.append(e)
                stack.append(e)
        if len(stack) > 1:
            raise ValueError(f'This page’s code has a {stack[-1].open} that never ends, so it can’t be edited here.')
        if pos < end:
            self.root.kids.append(Raw(source[pos:end], True))
        self.join(self.root)
        self.ids, count = {}, 0
        for node, _ in self.walk(self.root):
            node.id = str(count)
            self.ids[node.id] = node
            count += 1

    def join(self, parent):
        kids, group = [], []

        def close():
            if any(not k.blank() if isinstance(k, Raw) else True for k in group):
                kids.append(Words(group))
            else:
                kids.extend(group)
            group.clear()
        for k in parent.kids:
            styled = isinstance(k, Element) and look_of(k.open) and len(k.kids) == 1 and isinstance(k.kids[0], Raw) and k.kids[0].text
            if styled or isinstance(k, Raw) and k.text:
                group.append(k)
                continue
            close()
            kids.append(k)
            if isinstance(k, Element):
                self.join(k)
        close()
        parent.kids = kids

    def walk(self, parent):
        for k in parent.kids:
            if not isinstance(k, Raw):
                yield k, parent
            if isinstance(k, Element):
                yield from self.walk(k)

    def write(self, marks=False):
        return self.head + self.root.write(marks) + self.tail

    def find(self, id, kind):
        """The node, the list it is in, its place there, and the spacing before it."""
        node = self.ids[id]
        if not isinstance(node, kind):
            raise ValueError('That step does not fit this page.')
        parent = next((p for k, p in self.walk(self.root) if k is node), None)
        if not parent:
            raise ValueError('That part of the page is gone.')
        i = next(i for i, k in enumerate(parent.kids) if k is node)
        gap = [parent.kids[i - 1]] if i and isinstance(parent.kids[i - 1], Raw) and parent.kids[i - 1].blank() else []
        return node, parent.kids, i, gap

    def copy(self, node, prefix):
        new = copy.copy(node)
        if isinstance(node, Raw):
            return new
        new.id = f'{prefix}-{node.id}'
        self.ids[new.id] = new
        if isinstance(node, Element):
            new.open = re.sub(r'\sid="[^"]*"', '', node.open)  # an id may be on a page only once
            new.kids = [self.copy(k, prefix) for k in node.kids]
        return new

    def step(self, s):
        if s['do'] == 'words':
            node = self.find(s['id'], Words)[0]
            node.runs, node.changed = clean(s['runs']), True
        elif s['do'] == 'delete':
            _, kids, i, gap = self.find(s['id'], Element)
            del kids[i - len(gap):i + 1]
        elif s['do'] == 'copy':
            node, kids, i, gap = self.find(s['id'], Element)
            kids[i + 1:i + 1] = gap + [self.copy(node, s['as'])]
        elif s['do'] == 'move':
            node, kids, i, gap = self.find(s['id'], Element)
            if any(k is self.ids[s['by']] for k, _ in self.walk(node)) or s['id'] == s['by']:
                raise ValueError('Something can’t be moved inside itself.')
            del kids[i - len(gap):i + 1]
            _, kids, i, gap = self.find(s['by'], Element)
            if s['side'] == 'before':
                kids[i:i] = [node] + gap
            else:
                kids[i + 1:i + 1] = gap + [node]
        else:
            raise ValueError('That step is not known.')


def version(source):
    return hashlib.sha256(source.encode()).hexdigest()


def editable(path):
    source = path.read_text(encoding='utf-8')
    page = Page(source).write(marks=True)
    base = version(source)
    BASES[base] = source
    here = path.relative_to(DOCS).as_posix()
    info = {'token': TOKEN, 'page': here, 'base': base, 'fonts': FONTS,
            'pages': [[p.relative_to(DOCS).as_posix(), title(p.read_text(encoding='utf-8'))] for p in pages()]}
    data = json.dumps(info).replace('<', '\\u003c')
    script = f'<script>window.EDIT={data}</script><script src="/__edit/editor.js"></script>'
    i = page.rindex('</body>')
    return page[:i] + script + page[i:]


def save(page, base, disk, steps):
    """Replay the steps on the page as it was opened. `disk` is what the file should hold now."""
    path = next((p for p in pages() if p.relative_to(DOCS).as_posix() == page), None)
    if not path or base not in BASES:
        raise ValueError('That page was not found. Reload and try again.')
    with LOCK:
        if version(path.read_text(encoding='utf-8')) != disk:
            raise ValueError('This page was changed somewhere else since you opened it. Copy your new words, reload, and try again.')
        tree = Page(BASES[base])
        for s in steps:
            tree.step(s)
        source = tree.write()
        fd, tmp = tempfile.mkstemp(dir=path.parent, prefix='.edit-')
        with os.fdopen(fd, 'w', encoding='utf-8', newline='') as f:
            f.write(source)
        os.chmod(tmp, 0o644)
        os.replace(tmp, path)
    return version(source)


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
                try:
                    return self.reply(200, editable(p), 'text/html')
                except ValueError as e:
                    return self.reply(500, str(e), 'text/plain')
        super().do_GET()

    def do_POST(self):
        if not self.ours() or self.headers.get('X-Edit-Token') != TOKEN:
            return self.send_error(403)
        try:
            data = json.loads(self.rfile.read(int(self.headers.get('Content-Length', 0))) or '{}')
            if self.path == '/__edit/save':
                answer = {'disk': save(data['page'], data['base'], data['disk'], data['steps']), 'message': 'Saved on this Mac.'}
            elif self.path == '/__edit/publish':
                answer = {'message': publish()}
            else:
                return self.send_error(404)
            self.reply(200, json.dumps(answer), 'application/json')
        except KeyError:
            self.reply(400, json.dumps({'message': 'The editor got mixed up. Copy your new words, reload, and try again.'}), 'application/json')
        except (ValueError, OSError) as e:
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
