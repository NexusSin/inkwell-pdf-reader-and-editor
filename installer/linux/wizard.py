#!/usr/bin/env python3
# Morax setup wizard for Linux: a setup window in front of install.sh.
#
# install.sh starts it on desktops that have Python's GTK bindings (GTK 4, or GTK 3 where 4 is missing) and passes on
# its own options. The pages are the classic ones: Welcome, License, Options, Installing, Finished. It asks install.sh
# what this system allows (--probe), then runs install.sh again with no questions (--machine-progress) and the
# choices made, and shows the progress lines it prints. Steps that need root still go through install.sh and pkexec,
# so this window never sees a password. Exit status 3 means no window could be opened; install.sh then uses its
# zenity, whiptail or plain wizard instead. MORAX_WIZARD_GTK=3 forces GTK 3, for testing.
import os
import shutil
import subprocess
import sys
import threading

UNAVAILABLE = 3
APP = 'Morax'
HERE = os.path.dirname(os.path.abspath(__file__))
INSTALL_SH = os.path.join(HERE, 'install.sh')
BASH = shutil.which('bash') or '/bin/bash'
# The options this window decides; everything else (--payload-dir, --dry-run, --appimage, ...) goes to install.sh.
DECIDED = {'--system', '--default-viewer', '--no-default-viewer', '--desktop-shortcut'}

# Next to this file in the .run's payload; in a copy of the repository, where make-icons.mjs writes them.
def asset(*names):
    for name in names:
        path = os.path.normpath(os.path.join(HERE, name))
        if os.path.isfile(path):
            return path
    return None

SIDEBAR = asset('installer-sidebar.png', '../../build/installer-sidebar.png')
ICON = asset('icon.png', '../../build/icons/128x128.png')
LICENSE = asset('LICENSE', '../../LICENSE')
SIDEBAR_W, SIDEBAR_H = 220, 421   # the picture's own proportions (492 x 942)

CSS = '''
.wizard-panel { background-color: #110C08; }   /* the side picture's own dark umber (build/make-icons.mjs) */
.wizard-header { background-color: @theme_base_color; }
.wizard-title { font-size: 17pt; font-weight: 700; }
.wizard-heading { font-weight: 700; }
.wizard-log { font-family: monospace; font-size: 9pt; }
'''


def split_args(argv):
    forwarded, decided = [], set()
    i = 0
    while i < len(argv):
        if argv[i] == '--payload-dir' and i + 1 < len(argv):
            forwarded += argv[i:i + 2]
            i += 2
            continue
        (decided.add if argv[i] in DECIDED else forwarded.append)(argv[i])
        i += 1
    return forwarded, decided


def probe(forwarded):
    try:
        r = subprocess.run([BASH, INSTALL_SH, '--probe', *forwarded], stdin=subprocess.DEVNULL,
                           stdout=subprocess.PIPE, stderr=subprocess.DEVNULL, universal_newlines=True, timeout=60)
    except (OSError, subprocess.SubprocessError):
        return None
    if r.returncode != 0:
        return None
    return dict(line.split('=', 1) for line in r.stdout.splitlines() if '=' in line)


def load_gtk():
    import gi
    forced = os.environ.get('MORAX_WIZARD_GTK', '')
    for version in ([forced] if forced in ('3', '4') else ['4', '3']):
        try:
            gi.require_version('Gtk', version + '.0')
            gi.require_version('Gdk', version + '.0')
            gi.require_version('GdkPixbuf', '2.0')
            from gi.repository import Gtk
            return Gtk
        except (ValueError, ImportError):
            continue
    raise ImportError('no GTK')


class Wizard:
    def __init__(self, Gtk, Gdk, GdkPixbuf, Gio, GLib, facts, forwarded, decided):
        self.Gtk, self.Gdk, self.GdkPixbuf, self.Gio, self.GLib = Gtk, Gdk, GdkPixbuf, Gio, GLib
        self.v4 = Gtk.get_major_version() == 4
        self.facts, self.forwarded, self.decided = facts, forwarded, decided
        self.version = facts.get('version', '')
        self.dry_run = facts.get('dry_run') == '1'
        self.status = 0
        self.exec_path = None
        self.errors = []
        self.loop = GLib.MainLoop()
        self.busy = False

        self.load_css()
        win = self.window = Gtk.Window(title=' '.join(filter(None, [APP, self.version, 'Setup'])))
        win.set_default_size(680, -1)
        win.set_resizable(False)
        if self.v4:
            win.set_icon_name('morax')
            win.connect('close-request', lambda *_: self.on_close())
        else:
            if ICON:
                win.set_icon_from_file(ICON)
            win.connect('delete-event', lambda *_: self.on_close())

        outer = self.vbox()
        self.stack = Gtk.Stack()
        self.stack.set_transition_type(Gtk.StackTransitionType.CROSSFADE)
        self.stack.set_transition_duration(140)
        self.stack.set_vexpand(True)
        self.add(outer, self.stack, expand=True)
        self.add(outer, Gtk.Separator(orientation=Gtk.Orientation.HORIZONTAL))
        self.add(outer, self.button_bar())
        self.set_child(win, outer)

        self.build_welcome()
        self.build_license()
        self.build_options()
        self.build_installing()
        self.build_finished()
        self.show_page('welcome')

    # ---------- GTK 3 and 4 side by side ----------

    def load_css(self):
        Gtk = self.Gtk
        provider = Gtk.CssProvider()
        if self.v4:
            if hasattr(provider, 'load_from_string'):
                provider.load_from_string(CSS)
            else:
                provider.load_from_data(CSS, -1)
            Gtk.StyleContext.add_provider_for_display(self.Gdk.Display.get_default(), provider,
                                                      Gtk.STYLE_PROVIDER_PRIORITY_APPLICATION)
        else:
            provider.load_from_data(CSS.encode())
            Gtk.StyleContext.add_provider_for_screen(self.Gdk.Screen.get_default(), provider,
                                                     Gtk.STYLE_PROVIDER_PRIORITY_APPLICATION)

    def vbox(self, spacing=0):
        return self.Gtk.Box(orientation=self.Gtk.Orientation.VERTICAL, spacing=spacing)

    def hbox(self, spacing=0):
        return self.Gtk.Box(orientation=self.Gtk.Orientation.HORIZONTAL, spacing=spacing)

    def add(self, box, child, expand=False):
        if self.v4:
            box.append(child)
        else:
            box.pack_start(child, expand, expand, 0)
        return child

    def set_child(self, container, child):
        if self.v4:
            container.set_child(child)
        else:
            container.add(child)

    def css_class(self, widget, *names):
        for name in names:
            if self.v4:
                widget.add_css_class(name)
            else:
                widget.get_style_context().add_class(name)
        return widget

    def label(self, text, *classes):
        lab = self.Gtk.Label(label=text)
        lab.set_xalign(0)
        lab.set_yalign(0)
        lab.set_max_width_chars(58)
        if self.v4:
            lab.set_wrap(True)
        else:
            lab.set_line_wrap(True)
        return self.css_class(lab, *classes)

    def margins(self, widget, top, right, bottom, left):
        widget.set_margin_top(top)
        widget.set_margin_end(right)
        widget.set_margin_bottom(bottom)
        widget.set_margin_start(left)
        return widget

    def check(self, text):
        return self.Gtk.CheckButton(label=text, use_underline=True)

    # A read-only text box: the license, the install log, install.sh's message.
    def text_view(self, *classes):
        view = self.css_class(self.Gtk.TextView(), *classes)
        view.set_editable(False)
        view.set_cursor_visible(False)
        view.set_wrap_mode(self.Gtk.WrapMode.WORD_CHAR)
        view.set_left_margin(10)
        view.set_right_margin(10)
        view.set_top_margin(8)
        view.set_bottom_margin(8)
        return view

    # A choice and, under it, a line on what it means.
    def choice(self, box, button, note):
        group = self.vbox(2)
        self.add(group, button)
        if note:
            self.add(group, self.margins(self.label(note, 'dim-label'), 0, 0, 0, 28))
        self.add(box, group)

    def radio(self, text, group=None):
        Gtk = self.Gtk
        if self.v4:
            button = Gtk.CheckButton(label=text, use_underline=True)
            if group is not None:
                button.set_group(group)
            return button
        return Gtk.RadioButton.new_with_mnemonic_from_widget(group, text)

    def scrolled(self, child, height):
        sw = self.Gtk.ScrolledWindow()
        sw.set_policy(self.Gtk.PolicyType.NEVER, self.Gtk.PolicyType.AUTOMATIC)
        sw.set_size_request(-1, height)
        if not self.v4:
            sw.set_shadow_type(self.Gtk.ShadowType.IN)
        else:
            sw.set_has_frame(True)
        self.set_child(sw, child)
        return sw

    # A picture drawn at width x height logical pixels, sharp on HiDPI screens; cropped to fill, never stretched.
    def picture(self, path, width, height):
        Gtk = self.Gtk
        if self.v4:
            pic = Gtk.Picture.new_for_filename(path)
            pic.set_can_shrink(True)
            if hasattr(Gtk, 'ContentFit'):   # GTK 4.8 and later; before that the picture keeps its proportions
                pic.set_content_fit(Gtk.ContentFit.COVER)
            # A Picture asks for the image's full size (942 px tall here). A scrolled window that does not follow
            # its content asks for the size given and lets the picture fill whatever it gets.
            frame = Gtk.ScrolledWindow()
            frame.set_policy(Gtk.PolicyType.EXTERNAL, Gtk.PolicyType.EXTERNAL)
            frame.set_min_content_width(width)
            frame.set_min_content_height(height)
            frame.set_vexpand(True)
            frame.set_child(pic)
            return frame
        scale = 2
        pix = self.GdkPixbuf.Pixbuf.new_from_file(path)
        k = max(width * scale / pix.get_width(), height * scale / pix.get_height())
        pix = pix.scale_simple(max(1, round(pix.get_width() * k)), max(1, round(pix.get_height() * k)),
                               self.GdkPixbuf.InterpType.HYPER)
        x, y = (pix.get_width() - width * scale) // 2, (pix.get_height() - height * scale) // 2
        pix = pix.new_subpixbuf(max(0, x), max(0, y), width * scale, height * scale)
        img = self.hidpi_image(pix, scale)
        img.set_valign(Gtk.Align.START)
        return img

    # GTK 3 draws a pixbuf at one image pixel per screen pixel; a cairo surface can say it is twice as dense.
    # That needs python3-gi-cairo, so without it the picture is shown at its plain size.
    def hidpi_image(self, pix, scale):
        Gtk = self.Gtk
        try:
            return Gtk.Image.new_from_surface(self.Gdk.cairo_surface_create_from_pixbuf(pix, scale, None))
        except (TypeError, ValueError, ImportError):
            w, h = pix.get_width() // scale, pix.get_height() // scale
            return Gtk.Image.new_from_pixbuf(pix.scale_simple(w, h, self.GdkPixbuf.InterpType.HYPER))

    def icon(self, size):
        Gtk = self.Gtk
        if not ICON:
            return Gtk.Box()
        if self.v4:
            img = Gtk.Image.new_from_file(ICON)
            img.set_pixel_size(size)
            return img
        return self.hidpi_image(self.GdkPixbuf.Pixbuf.new_from_file_at_scale(ICON, size * 2, size * 2, True), 2)

    def show_window(self):
        if self.v4:
            self.window.present()
        else:
            self.window.show_all()

    # ---------- the frame: pages and buttons ----------

    def button_bar(self):
        Gtk = self.Gtk
        bar = self.margins(self.hbox(8), 10, 12, 10, 14)
        brand = self.label(f'{APP} {self.version}'.strip(), 'dim-label')
        brand.set_valign(Gtk.Align.CENTER)
        brand.set_hexpand(True)
        self.add(bar, brand, expand=True)
        self.back_btn = Gtk.Button(label='_Back', use_underline=True)
        self.next_btn = self.css_class(Gtk.Button(label='_Next', use_underline=True), 'suggested-action')
        self.cancel_btn = Gtk.Button(label='Cancel')
        for b in (self.back_btn, self.next_btn, self.cancel_btn):
            b.set_size_request(92, -1)
            self.add(bar, b)
        self.cancel_btn.set_margin_start(6)
        self.back_btn.connect('clicked', lambda *_: self.on_back())
        self.next_btn.connect('clicked', lambda *_: self.on_next())
        self.cancel_btn.connect('clicked', lambda *_: self.quit(0))
        if self.v4:
            self.window.set_default_widget(self.next_btn)
        else:
            self.next_btn.set_can_default(True)
        return bar

    # Welcome and Finished have the tall picture down the left; the other pages a header band, as in the classic
    # setup wizards (and in Morax's Windows installer).
    def outer_page(self, name):
        page = self.hbox()
        panel = self.css_class(self.vbox(), 'wizard-panel')
        if SIDEBAR:
            self.add(panel, self.picture(SIDEBAR, SIDEBAR_W, SIDEBAR_H))
        panel.set_size_request(SIDEBAR_W, SIDEBAR_H)
        self.add(page, panel)
        body = self.margins(self.vbox(12), 26, 26, 18, 26)
        body.set_hexpand(True)
        self.add(page, body, expand=True)
        self.stack.add_named(page, name)
        return body

    def inner_page(self, name, title, subtitle):
        page = self.vbox()
        header = self.css_class(self.hbox(12), 'wizard-header')
        words = self.margins(self.vbox(4), 14, 0, 14, 22)
        words.set_hexpand(True)
        self.add(words, self.label(title, 'wizard-heading'))
        self.add(words, self.margins(self.label(subtitle), 0, 0, 0, 14))
        self.add(header, words, expand=True)
        self.add(header, self.margins(self.icon(48), 8, 16, 8, 0))
        self.add(page, header)
        self.add(page, self.Gtk.Separator(orientation=self.Gtk.Orientation.HORIZONTAL))
        body = self.margins(self.vbox(10), 16, 24, 14, 36)
        body.set_vexpand(True)
        self.add(page, body, expand=True)
        self.stack.add_named(page, name)
        return body

    def show_page(self, name):
        self.page = name
        self.stack.set_visible_child_name('finished' if name == 'failed' else name)
        nxt, back, cancel = {
            'welcome': ('_Next', False, True),
            'license': ('_Next', True, True),
            'options': ('_Install', True, True),
            'installing': ('_Next', False, False),
            'finished': ('_Finish', False, False),
            'failed': ('_Close', True, False),
        }[name]
        self.next_btn.set_label(nxt)
        self.back_btn.set_sensitive(back)
        self.cancel_btn.set_sensitive(cancel)
        self.next_btn.set_sensitive(name != 'installing' and (name != 'license' or self.accept.get_active()))
        if name == 'options':
            self.update_options()
        self.next_btn.grab_focus()

    def on_next(self):
        page = self.page
        if page == 'welcome':
            self.show_page('license')
        elif page == 'license':
            self.show_page('options')
        elif page == 'options':
            self.start_install()
        elif page == 'finished':
            if self.open_now.get_visible() and self.open_now.get_active():
                self.launch()
            self.quit(0)
        elif page == 'failed':
            self.quit(1)

    def on_back(self):
        back = {'license': 'welcome', 'options': 'license', 'failed': 'options'}.get(self.page)
        if back:
            self.show_page(back)

    def on_close(self):
        if self.busy:
            return True   # not while install.sh is running: it would be left half done
        self.quit(1 if self.page == 'failed' else 0)
        return True

    def quit(self, status):
        self.status = status
        self.window.destroy()
        self.loop.quit()

    def run(self):
        self.show_window()
        self.loop.run()
        return self.status

    # ---------- the pages ----------

    def build_welcome(self):
        body = self.outer_page('welcome')
        self.add(body, self.label(f'Welcome to {APP} Setup', 'wizard-title'))
        version = f' {self.version}' if self.version else ''
        self.add(body, self.label(f'This will install {APP}{version} on your computer.'))
        self.add(body, self.label('Click Next to continue, or Cancel to exit Setup.'))
        if self.dry_run:
            self.add(body, self.label('This is a dry run: Setup shows what it would do and changes nothing.',
                                      'dim-label'))

    def build_license(self):
        Gtk = self.Gtk
        body = self.inner_page('license', 'License Agreement',
                               f'Please review the license terms before installing {APP}.')
        text = ''
        if LICENSE:
            with open(LICENSE, encoding='utf-8', errors='replace') as f:
                text = f.read()
        view = self.text_view()
        view.set_wrap_mode(Gtk.WrapMode.WORD)
        view.get_buffer().set_text(text or 'MIT License. See https://github.com/NexusSin/inkwell-pdf-reader-and-editor')
        self.add(body, self.scrolled(view, 190), expand=True)
        self.accept = self.check('I _accept the terms of the License Agreement')
        self.accept.connect('toggled', lambda *_: self.next_btn.set_sensitive(self.accept.get_active()))
        self.add(body, self.accept)

    def build_options(self):
        f = self.facts
        body = self.inner_page('options', 'Choose Install Options',
                               f'Choose who can use {APP}, and how it fits in with your desktop.')
        self.add(body, self.label('Install for:', 'wizard-heading'))
        is_root = f.get('root') == '1'
        deb = f.get('system_kind') == 'deb'

        self.just_me = self.radio('_Just for me')
        self.everyone = self.radio('_Everyone on this computer', self.just_me)
        me_note, all_note = 'In your home folder. No password needed.', ''
        me_ok = f.get('user_scope') == '1' and not is_root
        all_ok = is_root or f.get('pkexec') == '1'
        if is_root:
            me_note = 'Setup is running as root, so it installs for everyone.'
        elif f.get('userns') == 'restricted' and not me_ok:
            me_note = ("Not on this system: it only lets the app's security sandbox run from a program that root "
                       'owns (Ubuntu 24.04 and later).')
        elif not me_ok:
            me_note = ("Not on this system: without user namespaces the app's sandbox needs a helper that root "
                       'owns.')
        where = 'As a system package (.deb), with apt' if deb else 'In /opt/morax'
        if not all_ok:
            all_note = f'{where}. Needs pkexec (PolicyKit), which this system does not have.'
        elif is_root:
            all_note = f'{where}.'
        else:
            all_note = f'{where}. You will be asked for your password once.'
        for button, note, ok in ((self.just_me, me_note, me_ok), (self.everyone, all_note, all_ok)):
            button.set_sensitive(ok)
            self.choice(body, button, note)
        # Over an install that is there now (the .deb, /opt or the home folder), the same scope is offered again.
        installed = f.get('installed', '')
        if '--system' in self.decided or not me_ok:
            everyone = True
        elif installed == 'user':
            everyone = False
        elif installed in ('deb', 'system'):
            everyone = all_ok
        else:
            everyone = deb and all_ok
        (self.everyone if everyone else self.just_me).set_active(True)
        self.everyone.connect('toggled', lambda *_: self.update_options())

        self.add(body, self.margins(self.Gtk.Separator(orientation=self.Gtk.Orientation.HORIZONTAL), 4, 0, 2, 0))
        current = f.get('default_pdf_app', '')
        self.make_default = self.check(f'Make {APP} my _default app for PDF files')
        if current == 'morax.desktop':
            self.make_default.set_active(True)
            self.make_default.set_sensitive(False)
            note = 'It already is.'
        else:
            # On when it was chosen the last time (the state file says so), unless the options say otherwise.
            self.make_default.set_active('--default-viewer' in self.decided or (
                '--no-default-viewer' not in self.decided and f.get('state_default_viewer') == '1'))
            name = self.app_name(current)
            note = f'PDF files open with {name} now.' if name else ''
        self.choice(body, self.make_default, note)
        self.shortcut = self.check('Put a _shortcut on my desktop')
        # A first install puts one there; over an existing install, only if that install has one.
        self.shortcut.set_active('--desktop-shortcut' in self.decided or f.get('shortcut') == '1'
                                 or not f.get('installed'))
        self.add(body, self.shortcut)
        if is_root:
            for w in (self.make_default, self.shortcut):
                w.set_sensitive(False)
                w.set_active(False)
        self.previews = self.label('', 'dim-label')
        self.add(body, self.margins(self.previews, 6, 0, 0, 0))
        self.no_choice = not (me_ok or all_ok)
        self.update_options()   # now, so the window is sized for the longest text

    def app_name(self, desktop_id):
        if not desktop_id:
            return ''
        try:
            try:   # GLib 2.86 moved it to GioUnix
                import gi
                gi.require_version('GioUnix', '2.0')
                from gi.repository import GioUnix
                info = GioUnix.DesktopAppInfo.new(desktop_id)
            except (ImportError, ValueError):
                info = self.Gio.DesktopAppInfo.new(desktop_id)
            if info:
                return info.get_display_name()
        except (TypeError, AttributeError):
            pass
        return desktop_id[:-len('.desktop')] if desktop_id.endswith('.desktop') else desktop_id

    def update_options(self):
        if self.no_choice:
            self.previews.set_text('Neither way of installing works on this system from a window. '
                                   'Run the installer in a terminal instead: sh Morax-Setup-x86_64.run --no-gui')
            self.next_btn.set_sensitive(False)
            return
        # The .deb brings poppler-utils with it (a Recommends); other installs use it if it is there.
        previews = self.facts.get('pdftoppm') == '1' or (
            self.everyone.get_active() and self.facts.get('system_kind') == 'deb')
        text = f'{APP} is added to your apps menu. '
        if previews:
            text += 'File managers and the desktop show each PDF with a preview of its first page.'
        else:
            text += 'For previews of PDFs in file managers, install poppler-utils too.'
        self.previews.set_text(text)

    def build_installing(self):
        Gtk = self.Gtk
        body = self.inner_page('installing', 'Installing', f'Please wait while {APP} is installed on your computer.')
        row = self.hbox(8)
        self.spinner = Gtk.Spinner()
        self.add(row, self.spinner)
        self.step = self.label('Starting…')
        self.step.set_valign(Gtk.Align.CENTER)
        self.add(row, self.step, expand=True)
        self.add(body, row)
        self.bar = Gtk.ProgressBar()
        self.add(body, self.bar)
        self.log_view = self.text_view('wizard-log')
        buf = self.log_view.get_buffer()
        self.log_end = buf.create_mark(None, buf.get_end_iter(), False)
        self.add(body, self.margins(self.scrolled(self.log_view, 150), 6, 0, 0, 0), expand=True)

    def build_finished(self):
        body = self.outer_page('finished')
        self.done_title = self.add(body, self.label('', 'wizard-title'))
        self.done_text = self.add(body, self.label(''))
        self.done_hint = self.add(body, self.label('Click Finish to close Setup.'))
        self.open_now = self.check(f'_Open {APP} now')
        self.open_now.set_active(True)
        self.add(body, self.margins(self.open_now, 8, 0, 0, 0))
        # install.sh's message when it stops, or the steps a dry run would take.
        self.report = self.text_view()
        self.report_box = self.scrolled(self.report, 170)
        self.add(body, self.report_box, expand=True)
        if not self.v4:
            self.report_box.set_no_show_all(True)
        self.report_box.set_visible(False)

    def show_report(self, text):
        self.report.get_buffer().set_text(text)
        if self.v4:
            self.report_box.set_visible(True)
        else:
            self.report_box.set_no_show_all(False)
            self.report_box.show_all()

    # ---------- running install.sh ----------

    def log(self, text):
        buf = self.log_view.get_buffer()
        buf.insert(buf.get_end_iter(), text + '\n')
        buf.move_mark(self.log_end, buf.get_end_iter())
        self.log_view.scroll_mark_onscreen(self.log_end)

    def start_install(self):
        GLib = self.GLib
        argv = [BASH, INSTALL_SH, *self.forwarded, '--machine-progress',
                '--system' if self.everyone.get_active() else '--appimage',
                '--default-viewer' if self.make_default.get_active() else '--no-default-viewer']
        if self.shortcut.get_active():
            argv.append('--desktop-shortcut')
        self.errors, self.exec_path, self.target = [], None, 0.0
        self.log_view.get_buffer().set_text('')
        self.bar.set_fraction(0)
        self.step.set_text('Starting…')
        self.show_page('installing')
        try:
            proc = subprocess.Popen(argv, stdin=subprocess.DEVNULL, stdout=subprocess.PIPE, stderr=subprocess.PIPE)
        except OSError as e:
            self.finish(1, f'Could not start install.sh: {e}')
            return
        self.busy = True
        self.spinner.start()
        self.waiting = 3   # standard output, standard error, and the exit status
        # The pipes are read on threads; every line is handed to the main loop, which alone touches the window.
        for stream, on_line in ((proc.stdout, self.on_stdout), (proc.stderr, self.on_stderr)):
            threading.Thread(target=self.read_lines, args=(stream, on_line), daemon=True).start()
        threading.Thread(target=lambda: GLib.idle_add(self.on_exit, proc.wait()), daemon=True).start()
        GLib.timeout_add(40, self.ease_bar)

    def read_lines(self, stream, on_line):
        for raw in iter(stream.readline, b''):
            self.GLib.idle_add(on_line, raw.decode('utf-8', 'replace').rstrip('\n'))
        stream.close()
        self.GLib.idle_add(self.part_done)

    def on_stdout(self, line):
        if line.startswith('PROGRESS '):
            _, pct, *msg = line.split(' ', 2)
            try:
                self.target = max(self.target, min(1.0, int(pct) / 100))
            except ValueError:
                pass
            message = msg[0] if msg else ''
            self.step.set_text(message)
            self.log(message)
        elif line.startswith('INSTALLED '):
            self.exec_path = line[len('INSTALLED '):]
        elif line.strip():
            self.log(line)
        return False

    def on_stderr(self, line):
        self.errors.append(line)
        self.log(line)
        return False

    def on_exit(self, status):
        self.exit_status = status if status >= 0 else 1   # negative: killed by a signal
        return self.part_done()

    def part_done(self):
        self.waiting -= 1
        if self.waiting == 0:
            self.after_install()
        return False

    def after_install(self):
        status = self.exit_status
        message = '\n'.join(self.errors).strip()
        if message.startswith('Error: '):
            message = message[len('Error: '):]
        # install.sh prints INSTALLED only once everything is in place; without it the install is not done, even
        # with exit status 0.
        if status == 0 and not self.dry_run and not self.exec_path:
            status = 1
            buf = self.log_view.get_buffer()
            steps = buf.get_text(buf.get_start_iter(), buf.get_end_iter(), False).strip().splitlines()[-15:]
            message = f'Setup ended without saying that {APP} was installed.' + (
                '\n\nLast lines of the log:\n' + '\n'.join(steps) if steps else '')
        self.finish(status, message or f'Setup stopped (exit status {status}).')

    def ease_bar(self):
        if not self.busy:
            return False
        now = self.bar.get_fraction()
        self.bar.set_fraction(now + (self.target - now) * 0.18)
        return True

    def finish(self, status, message=''):
        self.busy = False
        self.spinner.stop()
        self.report_box.set_visible(False)
        if status != 0:
            self.done_title.set_text('Setup could not finish')
            self.done_text.set_text(f'{APP} was not installed. This is what went wrong:')
            self.done_hint.set_visible(False)
            self.open_now.set_visible(False)
            self.show_report(message)
            self.show_page('failed')   # Back goes to the options, to try again
            return
        self.bar.set_fraction(1.0)
        self.done_hint.set_visible(True)
        if self.dry_run:
            self.done_title.set_text('Dry run complete')
            self.done_text.set_text('Nothing was installed or changed. These are the steps Setup would take:')
            self.done_hint.set_visible(False)
            self.open_now.set_visible(False)
            buf = self.log_view.get_buffer()
            self.show_report(buf.get_text(buf.get_start_iter(), buf.get_end_iter(), False))
        else:
            self.done_title.set_text(f'Completing {APP} Setup')
            self.done_text.set_text(f'{APP} has been installed on your computer.')
            self.open_now.set_visible(bool(self.exec_path))
        self.show_page('finished')

    def launch(self):
        if not self.exec_path:
            return
        try:
            subprocess.Popen([self.exec_path], cwd=os.path.expanduser('~'), stdin=subprocess.DEVNULL,
                             stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, start_new_session=True)
        except OSError:
            pass


def main():
    forwarded, decided = split_args(sys.argv[1:])
    try:
        Gtk = load_gtk()
        from gi.repository import Gdk, GdkPixbuf, Gio, GLib
    except (ImportError, ValueError):
        return UNAVAILABLE
    GLib.set_prgname('morax-setup')
    GLib.set_application_name(f'{APP} Setup')
    # PyGObject initialises GTK on import; without a display there is nothing to draw on.
    if Gdk.Display.get_default() is None:
        ok = Gtk.init_check() if Gtk.get_major_version() == 4 else Gtk.init_check(sys.argv)[0]
        if not ok or Gdk.Display.get_default() is None:
            return UNAVAILABLE
    facts = probe(forwarded)
    if facts is None:
        return UNAVAILABLE
    return Wizard(Gtk, Gdk, GdkPixbuf, Gio, GLib, facts, forwarded, decided).run()


if __name__ == '__main__':
    sys.exit(main())
