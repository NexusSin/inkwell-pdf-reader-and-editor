#!/bin/sh
# Inkwell PDF's command, which Morax replaced (Morax was called Inkwell PDF up to 1.4.0). Inkwell 1.4.0's updater
# restarts "/opt/Inkwell PDF/inkwell-pdf" once it has installed Morax's package, and old menu entries or scripts may
# name it too: this starts Morax in its place.
exec "/opt/Morax/morax" "$@"
