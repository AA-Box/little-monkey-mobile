#!/usr/bin/env python3
"""Signs an archive that was built without a key, for App Store Connect.

    sign-ios.py LittleMonkey.xcarchive LittleMonkey.entitlements LittleMonkey.ipa

Needs a Mac. CERTIFICATE (a .p12 file) and PROFILE (a .mobileprovision file)
come from the environment in base64, PASSWORD is that of the .p12 file. What
does not fit together ends here with a reason, before Apple refuses it.
"""

import base64
import datetime
import os
import pathlib
import plistlib
import re
import shutil
import ssl
import subprocess
import sys
import tempfile


def run(*command):
    done = subprocess.run([str(part) for part in command], capture_output=True)
    if done.returncode != 0:
        # The arguments can hold a password, so only the name is shown.
        raise SystemExit(f"::error::{' '.join(command[:2])} failed: {(done.stderr or done.stdout).decode(errors='replace').strip()}")
    return done.stdout


def refuse(reason):
    raise SystemExit(f"::error::{reason} The README tells how to make the certificate and the profile.")


def import_certificate(keychain, file):
    """Puts the key into a keychain of its own.

    Returns the name that codesign knows it by, and the certificates in the file.
    """
    secret = os.urandom(16).hex()
    run("security", "create-keychain", "-p", secret, keychain)
    run("security", "set-keychain-settings", keychain)
    run("security", "unlock-keychain", "-p", secret, keychain)
    run("security", "import", file, "-k", keychain, "-f", "pkcs12", "-P", os.environ["PASSWORD"], "-T", "/usr/bin/codesign")
    run("security", "set-key-partition-list", "-S", "apple-tool:,apple:", "-s", "-k", secret, keychain)
    # codesign finds a key only in a keychain on this list.
    listed = re.findall(r'"(.+)"', run("security", "list-keychains", "-d", "user").decode())
    run("security", "list-keychains", "-d", "user", "-s", keychain, *listed)
    found = re.findall(r"\b[0-9A-F]{40}\b", run("security", "find-identity", "-p", "codesigning", keychain).decode())
    if len(set(found)) != 1:
        refuse("The .p12 file has to hold one certificate for signing together with its key.")
    pem = run("security", "find-certificate", "-a", "-p", keychain).decode()
    certificates = re.findall(r"-----BEGIN CERTIFICATE-----.+?-----END CERTIFICATE-----", pem, re.DOTALL)
    return found[0], [ssl.PEM_cert_to_DER_cert(certificate) for certificate in certificates]


def check_profile(profile, bundle, certificates):
    """Returns what the profile allows, if it is the right one for this app."""
    allowed = profile["Entitlements"]
    expected = f"{profile['TeamIdentifier'][0]}.{bundle}"
    if allowed["application-identifier"] != expected:
        refuse(f"The profile is for {allowed['application-identifier']}, not for {expected}.")
    if allowed.get("get-task-allow") or "ProvisionedDevices" in profile or profile.get("ProvisionsAllDevices"):
        refuse("The profile is not one for App Store Connect.")
    now = datetime.datetime.now(datetime.timezone.utc).replace(tzinfo=None)
    if profile["ExpirationDate"] <= now:
        refuse(f"The profile expired on {profile['ExpirationDate']:%Y-%m-%d}.")
    if not set(certificates) & set(profile["DeveloperCertificates"]):
        refuse("The profile was made for another certificate.")
    return allowed


def main(archive, asked_file, ipa):
    work = pathlib.Path(tempfile.mkdtemp(prefix="signing-"))
    keychain = work / "signing.keychain-db"
    try:
        [built] = pathlib.Path(archive, "Products/Applications").glob("*.app")
        app = work / "ipa/Payload" / built.name
        shutil.copytree(built, app, symlinks=True)
        info = plistlib.loads((app / "Info.plist").read_bytes())

        (work / "key.p12").write_bytes(base64.b64decode(os.environ["CERTIFICATE"]))
        identity, certificates = import_certificate(keychain, work / "key.p12")
        embedded = app / "embedded.mobileprovision"
        embedded.write_bytes(base64.b64decode(os.environ["PROFILE"]))
        profile = plistlib.loads(run("security", "cms", "-D", "-i", embedded))
        allowed = check_profile(profile, info["CFBundleIdentifier"], certificates)

        # An archive without a signature has lost what the app asked for.
        asked = plistlib.loads(pathlib.Path(asked_file).read_bytes())
        if missing := sorted(set(asked) - set(allowed)):
            refuse(f"The app needs {', '.join(missing)}, and the profile does not allow it.")
        own = ("application-identifier", "com.apple.developer.team-identifier", "get-task-allow", "beta-reports-active")
        entitlements = work / "entitlements.plist"
        entitlements.write_bytes(plistlib.dumps(asked | {name: allowed[name] for name in own if name in allowed}))

        sign = ("codesign", "--force", "--timestamp=none", "--keychain", keychain, "--sign", identity)
        for code in sorted((app / "Frameworks").glob("*")):
            run(*sign, code)
        run(*sign, "--entitlements", entitlements, "--generate-entitlement-der", app)
        run("codesign", "--verify", "--deep", "--strict", app)

        # With these, App Store Connect can name the lines in a crash report.
        symbols = work / "ipa/Symbols"
        symbols.mkdir()
        for dsym in sorted(pathlib.Path(archive, "dSYMs").glob("*.dSYM")):
            run("xcrun", "symbols", "-noTextInSOD", "-noDaemon", "-arch", "all", "-symbolsPackageDir", symbols, dsym)

        shutil.make_archive(str(work / "app"), "zip", work / "ipa")
        shutil.move(work / "app.zip", ipa)
        print(f"Signed {info['CFBundleIdentifier']} {info['CFBundleShortVersionString']} ({info['CFBundleVersion']})")
        print(f"for team {profile['TeamIdentifier'][0]}; the profile is valid until {profile['ExpirationDate']:%Y-%m-%d}")
    finally:
        subprocess.run(["security", "delete-keychain", str(keychain)], capture_output=True)
        shutil.rmtree(work, ignore_errors=True)


if __name__ == "__main__":
    main(*sys.argv[1:])
