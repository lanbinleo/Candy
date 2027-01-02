"""Small appearance portal for the private WebKitGTK test bus."""
import dbus
import dbus.service
from dbus.mainloop.glib import DBusGMainLoop
from gi.repository import GLib

SETTINGS = "org.freedesktop.portal.Settings"
APPEARANCE = "org.freedesktop.appearance"


class Appearance(dbus.service.Object):
    scheme = 2

    @dbus.service.method(SETTINGS, in_signature="ss", out_signature="v")
    def ReadOne(self, namespace, key):
        if (namespace, key) != (APPEARANCE, "color-scheme"):
            raise dbus.exceptions.DBusException("Unknown setting")
        return dbus.UInt32(self.scheme)

    @dbus.service.signal(SETTINGS, signature="ssv")
    def SettingChanged(self, namespace, key, value):
        pass

    @dbus.service.method("org.candy.Test", in_signature="u")
    def Change(self, value):
        self.scheme = value
        self.SettingChanged(APPEARANCE, "color-scheme", dbus.UInt32(value))


DBusGMainLoop(set_as_default=True)
bus = dbus.SessionBus()
name = dbus.service.BusName("org.freedesktop.portal.Desktop", bus, do_not_queue=True)
service = Appearance(name, "/org/freedesktop/portal/desktop")
print("ready", flush=True)
GLib.MainLoop().run()
