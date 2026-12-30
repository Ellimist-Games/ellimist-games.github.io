# Austinople Entertainment: the website

| Page | Folder |
|---|---|
| Austinople Entertainment (the front door) | `docs/index.html` |
| Austinople Podcast Network | `docs/podcasts` |
| Ellimist Games | `docs/games` |
| Each game | `docs/logothete`, `docs/rootwire` |

Podcast recordings do not go in this folder. They live on the podcast host and YouTube, and the pages link to them.

Plain HTML and CSS, nothing to install. The whole website is the `docs` folder; upload that folder to any web host.

## Change the words
1. Double-click `Edit Website.command` in this folder. The website opens in your browser, ready to edit.
2. Choose a page at the bottom left, click any text, and type. A blue box shows what is selected.
3. Use the bar at the bottom:
   - **Select more** grows the blue box to the list, card or whole section around the text.
   - **Duplicate** adds a copy right after it. **Move** puts it where you click next. **Delete** removes it.
   - Font, size, **B**, *I*, U and Color change everything in the blue box, or only the words you dragged across. **Original style** takes that off again.
   - **Undo** and **Redo** go back and forward one change at a time.
4. Click **Save** to keep the changes on this Mac, or **Put online** to save them and open GitHub Desktop.
5. In GitHub Desktop, click **Push origin**. The website updates a few minutes later.

Close the Terminal window when you are done. Menu words, like "Podcasts", are separate on each page.
The editor does not change pictures, link addresses, or the page titles and descriptions that search engines show. A duplicated link or button goes to the same place as the first one.

## Look at it on this computer
Run `python3 -m http.server 8123 --directory docs`, then open http://localhost:8123.
Opening the files by double-click shows the pages, but games will not start that way.

## Update The Logothete
1. In the game's folder, run `sh tools/export_web.sh`.
2. Copy everything in its `web/build` folder into `docs/logothete/play`.

## Update Rootwire
In the game's folder, run `python3 tools/release/build.py web site`. It builds the browser version and
copies it into `docs/rootwire/play`. Each version makes this folder about 50 MB bigger for good, so only do it for releases.

## Add a game
1. Copy the `docs/logothete` folder, give it the new game's name, and change the words and pictures in its `index.html`.
2. Put the game's web export in its `play` folder. For Godot, turn **Thread Support** off in the Web export settings, so it runs on any host.
3. In `docs/games/index.html`, copy one `<section class="game ...">` block and change it. Play links use `class="button"`, and Download links beside them use `class="button small"`.
4. Add the game to the `<nav>` at the top of each page.
5. In `docs/style.css`, copy the `.logothete{...}` line near the top to give the game its own colors.

## Put changes online
In GitHub Desktop, write a short summary, click **Commit to main**, then **Push origin**. The website updates a few minutes later.
