(() => {
  const status = document.querySelector('#status'), printButton = document.querySelector('#print');
  const retry = document.querySelector('#retry'), pages = document.querySelector('main');
  function sizeFor(frame, original) {
    if (!frame) return original;
    const [x,y,w,h] = frame, pad = Math.max(w,h) * .002;
    return [x-pad,y-pad,w+2*pad,h+2*pad];
  }
  function dimensions(box) {
    const [,,w,h] = box;
    if (!(w>0 && h>0) || !box.every(Number.isFinite)) throw Error('缺少图纸边界');
    const scale = 1600 / Math.max(w,h);
    return [w*scale,h*scale];
  }
  function printablePaths(body) {
    // The exporter writes each numeric class into <defs> and duplicates its paint on every path.
    // Preserve alternative styles and untouched path data when that exact class is unavailable.
    const classes = new Map(), names = new Set();
    for (const style of body.matchAll(/<style\b[^>]*>([\s\S]*?)<\/style>/g)) {
      const entry = /^\.(C\d+) \{([^{}]+)\}$/.exec(style[1]);
      if (!entry || !style[0].startsWith('<style>') || names.has(entry[1])) return body;
      names.add(entry[1]);
      classes.set(entry[2],entry[1]);
    }
    if (!classes.size) return body;
    return body.replace(/ data-handle="[0-9A-F]+" data-layer="[^"<>]+" style="([^"<>]+)"(?=\s*\/>)/g,
      (original,paint,offset) => {
        const name = classes.get(paint);
        return name && body.startsWith('<path d="',body.lastIndexOf('<',offset)) ? ' class="'+name+'"' : original;
      });
  }
  function exportedSvg(source) {
    // TaggedSVG in scripts/build.py emits this flat path format. Measure only its BORD paths.
    // Other SVG formats are laid out by the browser in their original document below.
    const header = /^<svg xmlns="http:\/\/www\.w3\.org\/2000\/svg" width="[^"<>]+" height="[^"<>]+" viewBox="([^"<>]+)">/.exec(source);
    if (!header || source.includes('<!') || source.includes('<?') || source.includes('&')) return null;
    const paper = document.createElementNS('http://www.w3.org/2000/svg','svg');
    paper.setAttribute('viewBox',header[1]);
    paper.classList.add('measure');
    paper.setAttribute('aria-hidden','true');
    for (const mark of source.matchAll(/\bdata-layer\s*=\s*(["'])BORD\1/g)) {
      const start = source.lastIndexOf('<',mark.index), end = source.indexOf('>',mark.index);
      if (start<0 || end<0) return null;
      const tag = source.slice(start,end+1);
      const path = /^<path d="([a-z\d.,+\s-]+)" data-handle="[\dA-F]+" data-layer="BORD" (?:style|class)="[^"<>]+"\s*\/>$/i.exec(tag);
      if (!path) return null;
      const line = document.createElementNS(paper.namespaceURI,'path');
      line.setAttribute('d',path[1]);
      line.setAttribute('data-layer','BORD');
      paper.append(line);
    }
    document.body.append(paper);
    let box;
    try {
      const view = paper.viewBox.baseVal;
      box = sizeFor(cadSheetFrame(paper),[view.x,view.y,view.width,view.height]);
    } finally { paper.remove(); }
    const [width,height] = dimensions(box);
    const opening = '<svg xmlns="http://www.w3.org/2000/svg" width="'+width+'" height="'+height+'" viewBox="'+box.join(' ')+'" preserveAspectRatio="xMidYMid meet">';
    return new Blob([opening,printablePaths(source.slice(header[0].length))],{type:'image/svg+xml'});
  }
  async function otherSvg(source) {
    const svgURL = URL.createObjectURL(new Blob([source],{type:'image/svg+xml'}));
    const frame = document.createElement('iframe');
    frame.className = 'measure';
    frame.setAttribute('sandbox','allow-same-origin');
    frame.setAttribute('aria-hidden','true');
    frame.tabIndex = -1;
    try {
      await new Promise((resolve,reject) => {
        frame.onload = resolve;
        frame.onerror = () => reject(Error('矢量图纸读取失败'));
        frame.src = svgURL;
        document.body.append(frame);
      });
      const svg = frame.contentDocument?.documentElement;
      if (svg?.localName !== 'svg') throw Error('矢量文件格式异常');
      const view = svg.viewBox.baseVal;
      const box = sizeFor(cadSheetFrame(svg),[view.x,view.y,view.width,view.height]);
      const [width,height] = dimensions(box);
      svg.setAttribute('viewBox',box.join(' '));
      svg.setAttribute('width',String(width));
      svg.setAttribute('height',String(height));
      svg.setAttribute('preserveAspectRatio','xMidYMid meet');
      return new Blob([new XMLSerializer().serializeToString(svg)],{type:'image/svg+xml'});
    } finally { frame.remove();URL.revokeObjectURL(svgURL); }
  }
  async function read(row,version,signal) {
    const asset = row.asset ? '?asset='+encodeURIComponent(row.asset) : '';
    try {
      const response = await fetch('/output/'+encodeURIComponent(row.id)+'/'+version+'.svg'+asset,{signal});
      if (!response.ok) throw Error(response.status===401?'登录已过期':'无法读取矢量图纸');
      return {source:await response.text()};
    } catch(error) { return {error}; }
  }
  async function compose(row,source) {
    const url = URL.createObjectURL(exportedSvg(source) || await otherSvg(source));
    const img = new Image();
    img.alt = row.code+' · '+row.title;
    img.src = url;
    try { await img.decode(); } catch { URL.revokeObjectURL(url);throw Error('图纸预览生成失败'); }
    const page = document.createElement('article');
    page.className = 'sheet';
    page.append(img);
    pages.append(page);
  }
  let completed = 0;
  async function prepare() {
    retry.hidden = true;
    const transfer = new AbortController();
    try {
      const job = JSON.parse(sessionStorage.getItem(location.hash.slice(1)));
      if (!job?.rows?.length || !['original','chinese'].includes(job.version)) throw Error('请从 PID 联动工作区选择图纸后打开预览');
      document.title = job.rows.length===1 ? job.rows[0].code+' · 打印' : 'PID 图纸 · '+job.rows.length+' 张';
      let pending = completed<job.rows.length ? read(job.rows[completed],job.version,transfer.signal) : null;
      for (;completed<job.rows.length;completed++) {
        const row = job.rows[completed];
        status.textContent = '正在准备 '+(completed+1)+' / '+job.rows.length+' · '+row.code;
        try {
          const {source,error} = await pending;
          if (error) throw error;
          const next = job.rows[completed+1];
          if (next) pending = read(next,job.version,transfer.signal);
          await compose(row,source);
        } catch (error) { throw Error(row.code+' · '+error.message); }
      }
      status.textContent = (job.version==='original'?'原文图纸':'中文图纸')+' · 共 '+completed+' 张';
      document.body.classList.add('ready');
      printButton.disabled = false;
      window.print();
    } catch (error) { status.textContent=error.message;retry.hidden=false; }
    finally { transfer.abort(); }
  }
  retry.onclick = prepare;
  printButton.onclick = () => window.print();
  prepare();
})();
