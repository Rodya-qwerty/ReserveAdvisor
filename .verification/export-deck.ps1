$ErrorActionPreference = 'Stop'
$root = Split-Path -Parent $PSScriptRoot
$file = Join-Path $root 'Django\defense\ReserveAdvisor.pptx'
$dest = Join-Path $root 'Django\defense\ReserveAdvisor.pdf'
$app = New-Object -ComObject PowerPoint.Application
$deck = $null
try {
  $deck = $app.Presentations.Open($file, -1, 0, 0)
  if ($deck.Slides.Count -ne 12) { throw 'Expected twelve slides' }
  $deck.SaveAs($dest, 32)
  Write-Output ('PowerPoint exported ' + $deck.Slides.Count + ' slides.')
} finally {
  if ($null -ne $deck) { $deck.Close() }
  if ($app.Presentations.Count -eq 0) { $app.Quit() }
}

