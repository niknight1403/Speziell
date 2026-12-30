"""Bind private beta4 evidence to one exact source revision and signed APK."""
import hashlib
import json
from pathlib import Path
import re
import subprocess
import sys

out = Path(sys.argv[1]).resolve()
expected, run_id, attempt, transport = sys.argv[2:]
assert re.fullmatch(r"[a-f0-9]{40}", expected)
assert re.fullmatch(r"\d+", run_id) and re.fullmatch(r"\d+", attempt)
assert transport == "EA:AA:2F:4B:E1:A8:89:3C:02:69:04:7B:76:0E:2D:B9:9A:84:06:CF:AC:6C:F7:09:C2:FB:BA:6C:D8:F2:8A:E6"
assert subprocess.check_output(["git", "rev-parse", "HEAD"], text=True).strip() == expected
assert (out / "SOURCE_REVISION").read_text().strip() == expected
tree = subprocess.check_output(["git", "rev-parse", "HEAD^{tree}"], text=True).strip()
assert re.fullmatch(r"[a-f0-9]{40}", tree)
apk_name = "Speziell-0.1.0-beta.4-intern.apk"
apk = out / apk_name
def digest(path):
    assert path.is_file() and not path.is_symlink() and path.stat().st_size > 0
    with path.open("rb") as file:
        return hashlib.file_digest(file, "sha256").hexdigest()
apk_hash = digest(apk)
assert (out / "SHA256SUMS").read_text().split()[0] == apk_hash
signature = (out / "signature.txt").read_text()
match = re.search(r"^Signer #1 certificate SHA-256 digest: ([0-9a-f]{64})$", signature, re.M)
assert match and "Verified using v2 scheme (APK Signature Scheme v2): true" in signature
assert "name='de.niknight1403.speziell.preview.beta4' versionCode='4' versionName='0.1.0-beta.4'" in (out / "package.txt").read_text()
candidate_manifest_path = out / "ANDROID_CANDIDATE_TEST_MANIFEST.json"
candidate_manifest = json.loads(candidate_manifest_path.read_text())
assert candidate_manifest == {
    "schema": 1, "candidate_only": True, "package": "de.niknight1403.speziell.preview.beta4",
    "version_code": 4, "version_name": "0.1.0-beta.4", "apk_file": apk_name,
    "apk_size_bytes": apk.stat().st_size, "apk_sha256": apk_hash,
    "distribution": "none", "install_scope": "owned-disposable-android-guest-only"
}
gate_report_path = out / "CANDIDATE_GATES.json"
gate_report = json.loads(gate_report_path.read_text())
assert gate_report.get("schema") == 1 and gate_report.get("status") == "passed"
gates = gate_report.get("gates")
assert isinstance(gates, dict)
for gate_name in ("browser", "postgresql"):
    gate = gates.get(gate_name)
    assert isinstance(gate, dict) and gate.get("status") == "passed"
    assert gate.get("required_cycles") == 2 and gate.get("completed_cycles") == 2
    assert isinstance(gate.get("executed_pass_markers"), int) and gate["executed_pass_markers"] >= 2
android_gate = gates.get("android_candidate")
assert isinstance(android_gate, dict) and android_gate.get("status") == "passed"
assert android_gate.get("required_cycles") == 2 and android_gate.get("completed_cycles") == 2
assert android_gate.get("required_steps_per_cycle") == 11
assert android_gate.get("required_steps") == 22 and android_gate.get("executed_steps") == 22
assert android_gate.get("same_artifact_across_cycles") is True

prior = out / "prior-preview.txt"
prior_text = prior.read_text()
assert "previous_source_revision=981992e46df8906299f7ee871c58368fc776b8dd" in prior_text
assert "previous_package=de.niknight1403.speziell.preview.beta3" in prior_text
assert "signing=temporary-rebuild-not-user-installed-certificate" in prior_text
prior_baseline = out / "prior-preview-baseline.txt"
prior_checks = []
for number in (1, 2):
    proof = out / f"prior-preview-cycle{number}.txt"
    assert proof.read_text() == prior_baseline.read_text() + f"PASS S41 separately installed prior Beta 3 unchanged after actual Beta 4 cycle{number}.\n"
    prior_checks.append({"cycle": number, "proof": proof.name, "sha256": digest(proof)})
backend = []
android = []
for number in (1, 2):
    report = out / f"backend/cycle{number}.txt"
    report_text = report.read_text()
    archive = re.search(r"^PASS S29 actual pg_dump.*SHA256 ([a-f0-9]{64}),", report_text, re.M)
    restored = re.search(r"^PASS S29 actual pg_restore.*SHA256 ([a-f0-9]{64}) identical", report_text, re.M)
    assert archive and restored
    assert "PASS S29 original quiesced source canonical fingerprint unchanged" in report_text
    assert "PASS S41 actual integrated customer-specialist-admin" in report_text
    assert "PASS M01 actual PostgreSQL authenticated private Unikate drafts" in report_text
    assert "PASS M02 actual PostgreSQL owner media and internal revision-bound review" in report_text
    assert "PASS M03 actual PostgreSQL exact keyset filters" in report_text
    assert "PASS M04 actual PostgreSQL exact safety declarations" in report_text
    assert "PASS M05 actual integrated owner-admin-buyer Unikate lifecycle" in report_text
    assert "PASS I01 actual admin-only PostgreSQL overview" in report_text
    assert "PASS I05 actual integrated workshop proof" in report_text
    assert "PASS I04 actual private inquiry and business" in report_text
    assert "PASS I03 actual authenticated local service" in report_text
    assert "PASS I02 actual owner-bound PostgreSQL queue" in report_text
    assert "PASS S29 ephemeral dedicated restore PostgreSQL container removed." in report_text
    backend.append({"cycle": number, "report": report.relative_to(out).as_posix(), "sha256": digest(report),
                    "synthetic_archive_sha256": archive[1], "synthetic_restore_fingerprint": restored[1]})
    base = out / f"cycle{number}"
    proof = {}
    for name in ("guest-target-verified.txt","install.txt","installed-package.txt","launch.txt","app-live.xml","signup-ui.xml","studio-live.xml",
                 "candidate-artifact-verified.txt","candidate-test-manifest.json","installed-apk-sha256.txt",
                 "pilot-safe.txt","host-legal-status.json","offline.txt","offline-launch.txt","offline-ui.xml",
                 "recovered-network.txt","recovered-live.xml","recovered-signup.xml"):
        path = base / name
        proof[name] = digest(path)
    assert (base / "guest-target-verified.txt").read_text().strip() == "PASS S119 install target is the sole owned disposable SpeziellTest emulator."
    assert (base / "candidate-test-manifest.json").read_bytes() == candidate_manifest_path.read_bytes()
    assert (base / "installed-apk-sha256.txt").read_text().strip() == apk_hash
    assert json.loads((base / "host-legal-status.json").read_text()) == {
        "imprintConfigured": False, "privacyConfigured": False, "publicSignupAllowed": False}
    assert (base / "pilot-safe.txt").read_text().splitlines() == [
        "/studio/pilot 401 private, no-store", "/studio/pilot/evidence 401 private, no-store"]
    android.append({"cycle": number, "apk_sha256": apk_hash, "evidence_sha256": proof})
assert backend[0]["synthetic_archive_sha256"] != backend[1]["synthetic_archive_sha256"]
fixture = out / "media-fixture.txt"
guest = out / "media-guest.txt"
assert guest.read_text().startswith("PASS S40 dedicated fresh Android guest booted after browser-heavy E2Es; actual DocumentsUI intent resolves.")
assert fixture.read_text().startswith("PASS S33 real Android system picker,")
unikate_fixture=out / "unikate-media-fixture.txt"
assert unikate_fixture.read_text().startswith("PASS M02 real Android Unikate system picker,")
unikate_integrated = out / "unikate-integrated-fixture.txt"
assert unikate_integrated.read_text().startswith("PASS M05 real Android Unikate picker-to-inquiry,")
system_integrated = out / "system-integrated-fixture.txt"
assert system_integrated.read_text().startswith("PASS I05 real Android Studio workflow navigation,")
manifest = {
    "schema": 1, "source_revision": expected, "source_tree": tree,
    "github_run_id": run_id, "github_run_attempt": attempt, "distribution": "private-internal-test", "candidate_only": True,
    "version_name": "0.1.0-beta.4", "version_code": 4,
    "package": "de.niknight1403.speziell.preview.beta4",
    "apk": apk_name, "apk_size_bytes": apk.stat().st_size, "apk_sha256": apk_hash,
    "android_candidate_test_manifest": {"file": candidate_manifest_path.name, "sha256": digest(candidate_manifest_path),
                                         "distribution": candidate_manifest["distribution"], "install_scope": candidate_manifest["install_scope"]},
    "candidate_gate_report": {
        "file": gate_report_path.name, "sha256": digest(gate_report_path),
        "browser": {"status": gates["browser"]["status"], "completed_cycles": gates["browser"]["completed_cycles"], "required_cycles": gates["browser"]["required_cycles"], "executed_pass_markers": gates["browser"]["executed_pass_markers"]},
        "postgresql": {"status": gates["postgresql"]["status"], "completed_cycles": gates["postgresql"]["completed_cycles"], "required_cycles": gates["postgresql"]["required_cycles"], "executed_pass_markers": gates["postgresql"]["executed_pass_markers"]},
        "android_candidate": {"status": android_gate["status"], "completed_cycles": android_gate["completed_cycles"], "required_cycles": android_gate["required_cycles"], "executed_steps": android_gate["executed_steps"], "required_steps": android_gate["required_steps"]}
    },
    "apk_signing_certificate_sha256": match[1], "signing": "ephemeral-preview-not-production",
    "transport_certificate_sha256": transport,
    "backend_acceptance": backend, "android_emulator_acceptance": android,
    "prior_preview_coexistence": {"source_proof": prior.name, "source_sha256": digest(prior), "baseline_sha256": digest(prior_baseline), "checks": prior_checks, "actual_user_device_or_signer_verified": False},
    "candidate_backend_scope": "actual isolated loopback E2E; signed guest uses unchanged read-only live service",
    "isolated_android_media_fixture": {"proof": fixture.name, "sha256": digest(fixture), "fresh_guest_proof": guest.name, "fresh_guest_sha256": digest(guest), "production_apk": False, "unikate_media_proof": unikate_fixture.name, "unikate_media_sha256": digest(unikate_fixture), "unikate_integrated_proof": unikate_integrated.name, "unikate_integrated_sha256": digest(unikate_integrated), "system_integrated_proof": system_integrated.name, "system_integrated_sha256": digest(system_integrated)},
    "public_signup": False, "imprint_configured": False, "privacy_configured": False,
    "production_data_mutated": False, "physical_device_tested": False
}
(out / "RELEASE_MANIFEST.json").write_text(json.dumps(manifest, indent=2, sort_keys=True) + "\n")
entries = []
for path in sorted(out.rglob("*")):
    assert not path.is_symlink(), "Unexpected symlink in encrypted evidence"
    if path.is_file() and path.name != "SHA256SUMS":
        relative = path.relative_to(out).as_posix()
        assert re.fullmatch(r"[a-zA-Z0-9._/-]+", relative)
        # Some diagnostic files (e.g. crash log) can legitimately be empty.
        with path.open("rb") as file:
            entries.append(f"{hashlib.file_digest(file, 'sha256').hexdigest()}  {relative}")
(out / "SHA256SUMS").write_text("\n".join(entries) + "\n")
print(f"PASS private Beta 4 manifest exact revision {expected}, tree {tree}, APK SHA256 {apk_hash}, signer SHA256 {match[1]}, {len(entries)} evidence files.")
