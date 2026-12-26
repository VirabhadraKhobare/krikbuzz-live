$ws = New-Object System.Net.WebSockets.ClientWebSocket
$ct = [System.Threading.CancellationToken]::None
$ws.ConnectAsync([Uri]"ws://localhost:4000/ws?matchId=demo&since=995", $ct).Wait()
$buf = New-Object byte[] 65536
$got = @()
$deadline = (Get-Date).AddSeconds(12)
while ((Get-Date) -lt $deadline -and $got.Count -lt 4) {
  $seg = [ArraySegment[byte]]::new($buf)
  try { $r = $ws.ReceiveAsync($seg, $ct); $r.Wait(3000) } catch { break }
  if (-not $r.Result.Count) { break }
  $msg = [Text.Encoding]::UTF8.GetString($buf, 0, $r.Result.Count) | ConvertFrom-Json
  if ($msg.type -eq 'ball') { $got += $msg.seq }
}
$ws.DisposeAsync().Wait()
"WS seq received in order: $($got -join ',')"
if (($got | Measure-Object -Minimum -Maximum).Minimum -ge 996 -and $got.Count -ge 4) { "WS REPLAY OK" } else { "WS CHECK NEEDED" }
