# dmgbuild settings for the disk image window (spec 8d, slice 5; mockup docs/mockups/DmgWindow.dc.html).
# Used by scripts/make-dmg.mjs:  dmgbuild -s scripts/dmg-settings.py -D app=<Live & On Cam.app> -D background=<png> "Live & On Cam" <out.dmg>
# The picture is 660 x 400 points; the window is 660 x 432 because the title bar is inside that height. The picture holds the headline, the arrow and the first-open line;
# the two icons and their names are Finder's, 128 points, centred at (180, 194) and (480, 194).
import os.path

app = defines["app"]  # noqa: F821  (dmgbuild provides `defines`)
background = defines["background"]  # noqa: F821
app_name = os.path.basename(app)

format = "UDZO"
filesystem = "HFS+"
files = [app]
symlinks = {"Applications": "/Applications"}
background = background  # background.png plus background@2x.png beside it: dmgbuild joins them for Retina screens

default_view = "icon-view"
show_status_bar = False
show_tab_view = False
show_toolbar = False
show_pathbar = False
show_sidebar = False
window_rect = ((200, 120), (660, 432))  # Finder counts the title bar (32 pt) in the height: 432 shows the whole 660 x 400 picture
icon_size = 128
text_size = 12
label_pos = "bottom"
arrange_by = None
icon_locations = {app_name: (180, 194), "Applications": (480, 194)}
