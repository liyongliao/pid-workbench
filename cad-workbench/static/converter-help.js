function converterHelp(engine, escape) {
  if (!engine || engine.available || !engine.downloadUrl) return '';
  return `<section class="notice"><h3>安装 DWG 转换器</h3>
    <p>服务器平台 ${escape(engine.platform)} / ${escape(engine.architecture)} · <a href="${escape(engine.downloadUrl)}" target="_blank" rel="noopener noreferrer">下载 ${escape(engine.downloadName)} ↗</a></p>
    <p>${escape(engine.guidance)}</p><p><code>${escape(engine.installDirectory)}</code></p>
    <p>安装完成后重启工作台，点击「重新检查」查看回读自检结果。</p></section>`;
}
