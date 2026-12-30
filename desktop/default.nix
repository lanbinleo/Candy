{ pkgs ? import <nixpkgs> { }, webBuild ? ../web/build, automation ? false
, vendor ? if builtins.pathExists ./build/vendor/Cargo.lock then ./build/vendor else null }:

let
  inherit (pkgs) lib;
  shell = pkgs.rustPlatform.buildRustPackage {
    pname = "candy-desktop";
    version = (builtins.fromTOML (builtins.readFile ./Cargo.toml)).package.version;
    src = lib.fileset.toSource {
      root = ./.;
      fileset = lib.fileset.unions [ ./Cargo.toml ./Cargo.lock ./src ./setup.html ];
    };
    cargoLock.lockFile = ./Cargo.lock;
    cargoDeps = vendor;
    buildFeatures = lib.optional automation "automation";
    nativeBuildInputs = [ pkgs.pkg-config pkgs.wrapGAppsHook3 ];
    buildInputs = [ pkgs.gtk3 pkgs.webkitgtk_4_1 pkgs.glib-networking pkgs.gsettings-desktop-schemas ];
  };
in
pkgs.runCommand "candy-capture" {
  nativeBuildInputs = [ pkgs.makeWrapper pkgs.rustc pkgs.stdenv.cc ];
  meta.mainProgram = "candy-capture";
} ''
  mkdir -p $out/bin $out/share/applications
  rustc --edition=2021 -C opt-level=s -C strip=symbols ${./launcher.rs} -o $out/bin/candy-capture
  makeWrapper ${shell}/bin/candy-desktop $out/bin/.candy-desktop \
    --set CANDY_LAUNCHER "$out/bin/candy-capture" \
    --set CANDY_WEB_ROOT ${webBuild}
  cat > $out/share/applications/candy-capture.desktop <<ENTRY
[Desktop Entry]
Name=Candy
Exec=$out/bin/candy-capture
Icon=${webBuild}/icon-192.png
Type=Application
Categories=Office;Utility;
StartupWMClass=candy-capture
ENTRY
''
