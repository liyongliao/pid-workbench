"""Build a new active library while preserving immutable revision history."""
import shutil

from management import read_json, write_json
from drawing_uploads import convert, install_artifacts


def publish(vault, stage, job, payload):
    import references
    from assembly_identity import record_append
    drawing = payload['drawing']
    data = stage / 'data'
    records = read_json(data / 'manifest.json')
    catalog = read_json(data / 'catalog.json')
    record = next((r for r in records if r['id'] == drawing), None)
    if not record or record['sha256'] != payload['previousDigest']:
        raise ValueError('图纸版本已变化，请重新选择')
    platform = record['platform']
    if job['kind'] == 'delete' and sum(r['platform'] == platform for r in records) == 1:
        from platform_logic import document, snapshot, table_path
        has_source = (vault.root/'site/logic-sources'/table_path(vault.root,platform,'ESD').parent.name).is_dir()
        if has_source or snapshot(vault.root,[platform])[platform] or any(document(vault.root,stage,[platform]).values()):
            path = data/'logic-platforms.json'
            write_json(path, sorted(set(read_json(path, [])) | {platform}))
    records.remove(record)
    catalog = [r for r in catalog if r['id'] != drawing]
    for folder in (stage/'output'/drawing, stage/'uploads'/drawing, data/'roundtrip-check'/drawing):
        if folder.is_dir():
            shutil.rmtree(folder)
    fields = ('dxf', 'workingDxf', 'workingRoundtrip')
    shared = {r.get(key) for r in records for key in fields}
    for key in fields:
        relative = record.get(key)
        if relative and relative not in shared:
            path = (stage / relative).resolve()
            if path.is_relative_to(stage.resolve()):
                path.unlink(missing_ok=True)
    for name in ('text-overrides.json', 'assembly-identities-v1.json'):
        path = data/name
        values = read_json(path, {})
        if drawing in values:
            del values[drawing]
            write_json(path, values)
    for path in (data/'attribute-jobs').glob('*.json'):
        if read_json(path).get('drawing') == drawing:
            folder = data/'attribute-revisions'/path.stem
            if folder.is_dir():
                shutil.rmtree(folder)
            path.unlink()
    for name in ('review-audit.json', 'quality.json'):
        path = data/name
        report = read_json(path, {})
        audit = report.get('reviewAudit') if name == 'quality.json' else report
        if audit and 'records' in audit:
            rows = [r for r in audit['records'] if r.get('drawing') != drawing]
            resolved = sum(r.get('status') == 'resolved' for r in rows)
            audit.update(records=rows, total=len(rows), resolved=resolved, pending=len(rows)-resolved)
        if report:
            for key in ('review', 'missingReferences'):
                if key in report:
                    report[key] = [r for r in report[key] if r.get('drawing') != drawing]
            write_json(path, report)
    titles = read_json(data/'titles.json', {})
    titles.pop(drawing, None)
    edits = read_json(data/'attribute-edits.json', {'blocks':{}, 'revisions':{}})
    edits['blocks'].pop(drawing, None)
    revision = edits['revisions'].pop(drawing, 0)
    replacing = job['kind'] == 'replace'
    if replacing:
        build = stage.parent/'conversion'
        convert(build, dict(payload, id=drawing), stage)
        install_artifacts(build, stage, drawing)
        bundle = read_json(stage/'uploads'/drawing/'result.json')
        records.append(bundle['manifest'])
        catalog.append(bundle['catalog'])
        titles[drawing] = payload['title']
        edits['revisions'][drawing] = revision + 1
    write_json(data/'titles.json', titles)
    write_json(data/'attribute-edits.json', edits)
    for path in data.glob('attribute-drafts*.json'):
        draft = read_json(path)
        blocks = draft['blocks']
        keys = [k for k,v in blocks.items() if v['drawing'] == drawing]
        if keys:
            for key in keys:
                del blocks[key]
            draft['counter'] += 1
            write_json(path, draft)
    overrides = read_json(data/'manual-links.json')
    for key, link in list(overrides['links'].items()):
        if link['drawing'] == drawing:
            del overrides['links'][key]
        elif not replacing and drawing in link['targets']:
            link['targets'].remove(drawing)
            if link.get('preferredTarget') == drawing:
                link['preferredTarget'] = None
    overrides['revision'] += 1
    write_json(data/'manual-links.json', overrides)
    previous = references.BASE
    try:
        references.BASE = stage
        changed = references.rebuild(records=records, catalog=catalog, append=True)
    finally:
        references.BASE = previous
    record_append(vault, vault.view(job['parent']), stage, changed, drawing)
