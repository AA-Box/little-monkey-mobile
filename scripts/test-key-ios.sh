#!/bin/bash
# Makes a certificate and a profile for a trial of sign-ios.py, with the form of
# Apple's but without their worth: no device and no store accepts the result.
#
#   test-key-ios.sh <directory> <bundle identifier>
#
# leaves key.p12, whose password is in PASSWORD, and app.mobileprovision there.
set -euo pipefail
cd "$1"
openssl req -x509 -newkey rsa:2048 -nodes -keyout key.pem -out certificate.pem -days 2 -config <(
  printf '%s\n' '[req]' 'distinguished_name=name' 'x509_extensions=use' 'prompt=no' \
    '[name]' 'CN=Apple Distribution: Little Monkey test (TESTTEAM00)' 'OU=TESTTEAM00' \
    '[use]' 'keyUsage=critical,digitalSignature' 'extendedKeyUsage=critical,codeSigning')
openssl pkcs12 -export -inkey key.pem -in certificate.pem -out key.p12 -passout env:PASSWORD
openssl x509 -in certificate.pem -outform DER -out certificate.der
python3 - "$2" <<'PYTHON'
import datetime, pathlib, plistlib, sys

team, now = "TESTTEAM00", datetime.datetime.now(datetime.timezone.utc).replace(tzinfo=None)
pathlib.Path("profile.plist").write_bytes(plistlib.dumps({
    "Name": "Little Monkey test",
    "TeamIdentifier": [team],
    "ApplicationIdentifierPrefix": [team],
    "CreationDate": now,
    "ExpirationDate": now + datetime.timedelta(days=2),
    "DeveloperCertificates": [pathlib.Path("certificate.der").read_bytes()],
    "Entitlements": {
        "application-identifier": f"{team}.{sys.argv[1]}",
        "com.apple.developer.team-identifier": team,
        "keychain-access-groups": [f"{team}.*"],
        "get-task-allow": False,
        "beta-reports-active": True,
    },
}))
PYTHON
openssl smime -sign -binary -nodetach -outform DER -signer certificate.pem -inkey key.pem \
  -in profile.plist -out app.mobileprovision
