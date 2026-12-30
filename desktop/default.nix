{ pkgs ? import <nixpkgs> { }, webBuild ? ../web/build }:

# Build the static site once with the web lockfile before evaluating this package.
pkgs.runCommand "candy-capture" {
  nativeBuildInputs = [ pkgs.makeWrapper ];
  meta.mainProgram = "candy-capture";
} ''
  mkdir -p $out/lib/candy/desktop $out/lib/candy/web $out/bin $out/share/applications
  cp ${./main.cjs} $out/lib/candy/desktop/main.cjs
  cp ${./preload.cjs} $out/lib/candy/desktop/preload.cjs
  cp ${./setup.html} $out/lib/candy/desktop/setup.html
  cp -r ${webBuild} $out/lib/candy/web/build
  makeWrapper ${pkgs.electron}/bin/electron $out/bin/candy-capture \
    --set CANDY_LAUNCHER candy-capture \
    --add-flags "$out/lib/candy/desktop/main.cjs --ozone-platform-hint=auto --enable-wayland-ime"
  cat > $out/share/applications/candy-capture.desktop <<ENTRY
[Desktop Entry]
Name=Candy
Exec=$out/bin/candy-capture
Icon=$out/lib/candy/web/build/icon-192.png
Type=Application
Categories=Office;Utility;
ENTRY
''
