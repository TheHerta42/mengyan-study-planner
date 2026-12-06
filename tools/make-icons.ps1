Add-Type -AssemblyName System.Drawing
$iconRoot = Join-Path (Split-Path -Parent $PSScriptRoot) 'public'
foreach ($size in @(192, 512)) {
    $bitmap = [Drawing.Bitmap]::new($size, $size)
    $graphics = [Drawing.Graphics]::FromImage($bitmap)
    $graphics.SmoothingMode = [Drawing.Drawing2D.SmoothingMode]::AntiAlias
    $graphics.Clear([Drawing.ColorTranslator]::FromHtml('#fff3f6'))
    $pink = [Drawing.SolidBrush]::new([Drawing.ColorTranslator]::FromHtml('#e891ad'))
    $gold = [Drawing.SolidBrush]::new([Drawing.ColorTranslator]::FromHtml('#ffda8a'))
    $scale = $size / 192.0
    $graphics.TranslateTransform($size/2, $size/2)
    for ($petal = 0; $petal -lt 5; $petal++) {
        $graphics.FillEllipse($pink, [single](-25*$scale), [single](-85*$scale), [single](50*$scale), [single](102*$scale))
        $graphics.RotateTransform(72)
    }
    $graphics.FillEllipse($gold, [single](-17*$scale), [single](-17*$scale), [single](34*$scale), [single](34*$scale))
    $bitmap.Save((Join-Path $iconRoot ('icon-' + $size + '.png')), [Drawing.Imaging.ImageFormat]::Png)
    $pink.Dispose(); $gold.Dispose(); $graphics.Dispose(); $bitmap.Dispose()
}
