#!/bin/bash
# Self-use device build. No Apple signing identity is required or read here.
set -euo pipefail
cd "$(dirname "$0")/../.."
root="$PWD"
src="$root/clients/apple"
app="$src/CML.swiftpm"
stage="$(mktemp -d "${RUNNER_TEMP:-${TMPDIR:-/tmp}}/cml-ios.XXXXXX")"
bundle="$stage/Payload/CML.app"
out="$root/release"
mkdir -p "$bundle" "$out"
export SDKROOT="$(xcrun --sdk iphoneos --show-sdk-path)"
cc="$(xcrun --sdk iphoneos --find clang)"
arch=arm64
target=arm64-apple-ios18.1
xcodebuild -version
go version
swiftc -version
cd "$root/clients/netcore"
tags="$(tr -d '\n\r' < tags.txt)"
go mod verify
go test -mod=readonly -count=1 .
export GOOS=ios GOARCH="$arch" CGO_ENABLED=1
export CC="$cc -target $target -isysroot $SDKROOT"
export CGO_CFLAGS="-target $target -isysroot $SDKROOT"
export CGO_LDFLAGS="$CGO_CFLAGS"
go build -trimpath -mod=readonly -buildvcs=false -buildmode=c-archive -tags "$tags" -ldflags="-s -w -buildid=" -o "$stage/cmlnet.a" .
cd "$src"
xcrun --sdk iphoneos swiftc -sdk "$SDKROOT" -target "$target" -swift-version 5 -O -parse-as-library \
  -D CML_EMBEDDED -module-name CarbonStudy -import-objc-header "$src/CMLNetwork.h" \
  "$app/Endpoint.swift" "$app/PrivateNetwork.swift" "$app/BrowserController.swift" "$app/StudyApp.swift" \
  "$stage/cmlnet.a" -framework CoreFoundation -framework Security -framework SystemConfiguration \
  -framework Network -framework CFNetwork -framework UIKit -framework WebKit -framework CoreTelephony \
  -lresolv -lz -lsqlite3 -o "$bundle/CML"
cp Info.plist "$bundle/Info.plist"
xcrun actool "$app/Assets.xcassets" --platform iphoneos --target-device ipad --target-device iphone \
  --minimum-deployment-target 18.1 --app-icon AppIcon --compile "$bundle" \
  --output-partial-info-plist "$stage/icons.plist" --output-format human-readable-text
/usr/libexec/PlistBuddy -c "Merge $stage/icons.plist" "$bundle/Info.plist"
plutil -lint "$bundle/Info.plist"
plutil -extract NSCameraUsageDescription raw "$bundle/Info.plist"
file "$bundle/CML" | grep -q arm64
test -s "$bundle/Assets.car"
# An ad-hoc code directory for packaging; AltStore must re-sign it on the device.
codesign --force --timestamp=none --sign - "$bundle"
codesign --verify --strict "$bundle"
cd "$stage"
COPYFILE_DISABLE=1 /usr/bin/zip -q -X -r "$stage/CML-iPad.ipa" Payload
python3 - "$stage/CML-iPad.ipa" <<'PY'
import sys, zipfile, plistlib, hashlib, stat, pathlib
archive=pathlib.Path(sys.argv[1])
with zipfile.ZipFile(archive) as z:
    assert z.testzip() is None
    for name in z.namelist():
        assert name.startswith("Payload/") and ".." not in name
        assert not any(v in name.lower() for v in ("verification/","data/","runs/",".sqlite",".mobileprovision",".key",".p12",".env",".git/"))
    plist=plistlib.loads(z.read('Payload/CML.app/Info.plist'))
    assert plist['CFBundleIdentifier']=='app.carbonmodellab.study'
    assert plist['NSCameraUsageDescription'] and 2 in plist['UIDeviceFamily']
    assert z.getinfo('Payload/CML.app/CML').external_attr >> 16 & stat.S_IXUSR
    assert not any(n.endswith(('.dylib','.appex')) for n in z.namelist())
print('Checked arm64 app bundle with camera description, embedded networking and no private provisioning profile.')
PY
cp "$stage/CML-iPad.ipa" "$out/CML-iPad.ipa"
cd "$out"
shasum -a 256 CML-iPad.ipa > CML-iPad.ipa.sha256
cat CML-iPad.ipa.sha256
