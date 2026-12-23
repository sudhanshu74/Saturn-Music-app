# Physical Safari lab · Phase 2.3.7

The [physical Safari run](SAFARI-RESULTS.md) has ended. **Obtain fresh approval before adding a firewall rule, binding Wi-Fi or installing and trusting the test root.** The following commands are for the developer to run after approval. No app servers, database, account, real music, tunnel or internet connection are needed. Use a trusted private Wi-Fi with no port forwarding. Keep the laptop awake. Use low volume.

## 1. Identify the two addresses

From a normal Windows PowerShell window at the repository root run

```powershell
Get-NetConnectionProfile | Select-Object InterfaceAlias, NetworkCategory
Get-NetIPConfiguration | Select-Object InterfaceAlias, IPv4Address, IPv4DefaultGateway
Get-NetTCPConnection -State Listen -LocalPort 8443 -ErrorAction SilentlyContinue
```

Use the **Wi-Fi** interface with the private network profile and the expected router. Stop if it is public or port 8443 is occupied. On iPhone open Settings → Wi-Fi → ⓘ beside the same network → IPv4 Address → IP Address. Use the phone address, not Router. Do not change Private Wi-Fi Address. Recheck addresses after reconnecting. The lab accepts only distinct private IPv4 addresses. Stop if client isolation prevents local connections.

## 2. Generate short-lived fixtures offline

In that same normal window run

```powershell
$laptop = Read-Host 'Laptop Wi-Fi IPv4'
$phone = Read-Host 'iPhone Wi-Fi IPv4'
$lines = powershell.exe -NoProfile -ExecutionPolicy RemoteSigned -File .\tools\playback-lab\fixtures.ps1 -MobileIP $laptop
if ($LASTEXITCODE -ne 0) { throw 'Fixture generation failed' }
$lines
$dir = $lines[-1]
Get-FileHash -Algorithm SHA256 -LiteralPath "$dir\Saturn-Lab.cer"
```

Requires Windows PowerShell 5.1, Node 22, Windows Media Foundation and Git for Windows OpenSSL. Expect cert.pem OK, a unique Saturn-Lab name, matching root SHA-256 fingerprint (ignore punctuation) and a new directory in %TEMP%. The one-day leaf covers only the laptop IP. The encrypted signing key is discarded during generation. Never transfer the directory or key.pem. Regenerate if expired or the laptop IP changes.

## 3. Temporary trust on the test iPhone only

After approval copy **only Saturn-Lab.cer** to a trusted USB-C drive. Eject it, attach to the iPhone and open the certificate from Files → Browse → the drive. Open Settings → Profile Downloaded (or General → VPN & Device Management → downloaded profile). Inspect More Details and compare the unique name and SHA-256 fingerprint to the laptop before installing. Stop if identity cannot be established. Install with the device passcode. Under Settings → General → About → Certificate Trust Settings enable full trust only for this test root and confirm. [Apple trust instructions](https://support.apple.com/en-us/102390).

This adds device-wide trust. Use the shortest practical test window, avoid unrelated browsing and remove it immediately afterward even on failure. Never bypass Safari certificate warnings or change Windows trust.

## 4. Open the lab after network approval

In a separate **administrator** PowerShell window use the same addresses and Wi-Fi alias. Leave this window open for cleanup. Do not change existing rules. Stop if the firewall is off or the network is not Private.

```powershell
$laptop = Read-Host 'Laptop Wi-Fi IPv4'
$phone = Read-Host 'iPhone Wi-Fi IPv4'
$wifi = Read-Host 'Wi-Fi interface alias'
$node = (Get-Command node.exe).Source
if ((Get-NetConnectionProfile -InterfaceAlias $wifi -ErrorAction Stop).NetworkCategory -ne 'Private' -or !(Get-NetFirewallProfile -Name Private).Enabled) { throw 'Check network' }
if (!(Get-NetIPAddress -InterfaceAlias $wifi -IPAddress $laptop -ErrorAction Stop)) { throw 'Wrong local address' }
if ($phone -ne ([ipaddress]$phone).IPAddressToString -or $phone -notmatch '^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)' -or $phone -eq $laptop) { throw 'Check phone IP' }
$rule = 'SaturnPhone-' + [guid]::NewGuid()
New-NetFirewallRule -Name $rule -DisplayName $rule -Direction Inbound -Action Allow -Profile Private -InterfaceAlias $wifi -Program $node -Protocol TCP -LocalPort 8443 -LocalAddress $laptop -RemoteAddress $phone -EdgeTraversalPolicy Block
$rule
```

In the **normal** repository window run

```powershell
node .\tools\playback-lab\mobile.cjs $dir $laptop $phone
```

Decline broad Windows network prompts. The server binds only the selected IPv4, rejects other source addresses and stops after 45 minutes. IP filtering alone cannot prove device identity. Enter the printed HTTPS address including port and trailing slash in **Safari**, allow local network access if prompted and enter the temporary laptop code under **Pair tab**. Keep the code private. Ten wrong guesses lock the run. If the certificate fails, check time, IP and trust. If Worker is unavailable wait for activation, then reload and pair again. Do not disable security settings.

## 5. Test and collect evidence

1. Record iOS version, normal/private mode, device and test time. Choose Plain HTTPS and MP3. Tap Play fresh, listen and check for playing and startup milliseconds. Pause and resume, then seek forward and back before the 16-second tone ends. Try Next and Previous. Formats cycle MP3 → AAC/M4A → WAV. Repeat with M4A and WAV. If playback fails record the exact error and whether any media HTTP request appeared.
2. Repeat all three formats for Worker, Cookie and Blob. Start each from **Play fresh**. If autoplay is refused try the native play button and record that a second gesture was required. Record first attempt and retries separately. Tap Refresh HTTP after each run. Compare 200 full bodies and 206 ranges. Buffered seeks may make no new request. Blob fetches the full file before playback. A 206 probe alone does not demonstrate progressive playback.
3. On each protected transport tap Renew + probe (206, 2 B), Test copied URL (403, 0 B), Expire + probe (401, 0 B), then Renew + probe and Play fresh. Also wait 65 seconds after renewal without playback and tap Check access (401 expected, shown as CHECK since normal access expects 206). Worker may renew on a new media request. Existing buffers and downloaded Blobs can outlive permission expiry.
4. The copied URL test requests the native route without cookies or the Worker/Blob upstream without proof. It never exports a token. It does not simulate copying an in-memory Blob or an already authenticated Safari session. Plain HTTPS is intentionally a synthetic control without playback authorization.
5. Pair two normal tabs with the same code. Renew different tracks and check both. Tap Logout + probe in one (403) and Check access in the other (403 expected, CHECK). Verify renewal fails until re-paired. Existing buffered audio may finish. Repeat in Private Browsing and confirm a separate private session survives normal logout. Record any worker or cookie differences.
6. For each transport start fresh, immediately switch apps for 5 seconds and return. Repeat with screen locked, try lock-screen pause/resume and seek if offered, unlock before the tone ends and record audible continuity, elapsed time and any stalls. Repeat once with a brief Wi-Fi interruption and recheck IPs. Short fixtures cannot establish long background streaming.
7. Refresh HTTP then **Copy report** before logout, reload or closing each tab. Paste into a local note. Add audible observations, lock controls and mode. Logs contain the last 160 events newest first and last 80 media requests oldest first per tab. Bytes count server body writes including probes and retries, not confirmed reception. Startup measures tap to first playing event. Media codes 1/2/3/4 indicate abort/network/decode/unsupported. No requests plus a media error is a distinct result. Review and redact identifying information before sharing. No inspector needed.

## 6. Cleanup even if a step fails

Stop the server with Ctrl+C. In the same administrator window remove just the generated rule and verify no listener remains.

```powershell
Remove-NetFirewallRule -Name $rule -ErrorAction Stop
Get-NetFirewallRule -Name $rule -ErrorAction SilentlyContinue
Get-NetTCPConnection -State Listen -LocalPort 8443 -ErrorAction SilentlyContinue
```

Close the test tabs. Disable the root under Certificate Trust Settings, then Settings → General → VPN & Device Management → matching Saturn-Lab profile → Remove Profile. Verify absence. In Settings → Apps → Safari → Advanced → Website Data remove only the test host if listed. Delete the public certificate from the drive. In the normal window verify the generated directory name and remove only those files.

```powershell
$target = (Resolve-Path -LiteralPath $dir -ErrorAction Stop).Path
if ((Split-Path -Parent $target) -ne (Resolve-Path -LiteralPath $env:TEMP).Path -or (Split-Path -Leaf $target) -notmatch '^saturn-236-[a-f0-9-]{36}$') { throw 'Check temporary path' }
Get-ChildItem -LiteralPath $target
foreach ($name in 'cert.pem','key.pem','extensions.txt','leaf.csr','root.pem','Saturn-Lab.cer','m4a.wav','mp3.wav','tone.m4a','tone.mp3') {
    Remove-Item -LiteralPath (Join-Path $target $name) -ErrorAction Stop
}
if (!(Get-ChildItem -LiteralPath $target -Force)) { Remove-Item -LiteralPath $target }
```

Return results per transport and format with startup, HTTP statuses/ranges, bytes, seeks, pause/resume, next/previous, denial and renewal, two-tab logout, background, private mode and errors. This single-origin simulation does not test production cross-site policy or a live gateway.
