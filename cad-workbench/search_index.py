"""Normalize CAD search fields once for each published catalog."""
from functools import lru_cache
import re
from rapidfuzz import fuzz
from scripts.references import CODE_RE, keys as drawing_keys, prepare, source_number

def normalized(value):
    return re.sub(r'[^A-Z0-9\u4e00-\u9fff]','',value.upper())

class SearchIndex:
    def __init__(self,catalog, marks=None, previous=None, *, blocks=None, printed=None, valves=None, fittings=None, dimensions=None):
        self.valves=valves
        self.valve_query=lru_cache(maxsize=128)(self._valve_query)
        self.dimensions=lru_cache(maxsize=None)(dimensions) if dimensions else None
        self.marks=lru_cache(maxsize=128)(marks) if marks else None
        self.blocks=lru_cache(maxsize=128)(blocks) if blocks else None
        self.printed=lru_cache(maxsize=128)(printed) if printed else None
        self.text_roles=lru_cache(maxsize=128)(self._text_roles)
        self.extra_equipment=lru_cache(maxsize=128)(self._extra_equipment)
        self.components=lru_cache(maxsize=1)(lambda:self._component_names(valves,fittings)) if valves or fittings else None
        self.rows=[]
        self.sources={}
        self.drawing_numbers={}
        for d in catalog:
            team=d.get("team","工艺")
            printed=source_number(d)
            primary=prepare(printed or d["code"])
            self.drawing_numbers[d["id"]]=(primary,set(drawing_keys(primary)),prepare(d["code"]))
            fields=("id","title","code","platform","entityCount")
            source=(*[d[k] for k in fields],team,d.get("search",""),d.get("equipment",[]))
            prior=previous.sources.get(d["id"]) if previous else None
            if prior and prior[0]==source:
                self.rows.append(prior[1])
                self.sources[d["id"]]=prior
                continue
            identity={k:d[k] for k in fields}
            identity["team"]=team
            equipment=[]
            for e in d.get("equipment",[]):
                tag=normalized(e["tag"])
                short=normalized(re.sub(r'^(CEPD?|WHP[A-Z]|WP[A-Z]|PRP)-','',e["tag"].upper()))
                equipment.append((tag,short,normalized(e["tag"]+e["name"]+e.get("search","")),
                                  dict(e,drawingId=d["id"],drawingTitle=d["title"],team=team,platform=d["platform"])))
            row=(identity,normalized(d["title"]+d["code"]),normalized(d.get("search","")),equipment)
            self.sources[d["id"]]=(source,row)
            self.rows.append(row)
        self.match=lru_cache(maxsize=64)(self._search)
        self.inventory=lru_cache(maxsize=1)(lambda platform,team: self._inventory(catalog,platform,team))

    def _component_names(self,valves,fittings):
        by_name={}
        for sheet,_,_,_ in self.rows:
            if sheet['platform']!='PRP':continue
            for kind,locations in (('阀门',valves),('管件',fittings)):
                if not locations:continue
                for row in locations(sheet['id']):
                    category=row.get('kind',kind)
                    title=row['title']
                    label=title+(' · '+row['tag'] if row.get('tag') else '')
                    mark=dict(handle=row['handle'],text=label,kind='原图'+category+'图符')
                    for name in {category,title}:
                        by_sheet=by_name.setdefault(normalized(name),{})
                        by_sheet.setdefault(sheet['id'],[]).append(mark)
        return by_name

    def _valve_query(self,query,platform,team,drawing=None):
        from valve_query import matching_fields,location
        groups=[]
        if self.valves and query.valid and platform in ('','PRP'):
            for sheet,_,_,_ in self.rows:
                if sheet['platform']!='PRP' or (drawing and drawing!=sheet['id']) or (team and team!=sheet['team']):
                    continue
                hits=[]
                for valve in self.valves(sheet['id']):
                    fields=matching_fields(valve,query)
                    if fields is not None:
                        hits.append(location(valve,fields))
                if hits:
                    groups.append(dict(sheet,score=260,marks=hits,symbolName=query.title))
        return dict(drawings=groups,total=len(groups),equipment=[],equipmentTotal=0,valveQuery=True)

    def _inventory(self,catalog,platform,team):
        rows,coverage=[],{}
        for drawing in catalog:
            if (platform and drawing["platform"]!=platform) or (team and drawing.get("team","工艺")!=team):continue
            equipment=self.equipment_for(drawing)
            region=drawing["platform"]
            stats=coverage.setdefault(region,dict(platform=region,drawings=0,equipment=0))
            stats["drawings"]+=1
            stats["equipment"]+=len(equipment)
            rows.extend(dict(e,drawingId=drawing["id"],drawingTitle=drawing["title"],
                             team=drawing.get("team","工艺"),platform=region) for e in equipment)
        return rows,list(coverage.values())

    def printed_mark(self,term,platform,team):
        from drawing_marks import printed_key
        key=printed_key(term)
        drawings=[]
        if key and self.printed and platform in ('','PRP'):
            for sheet,_,_,_ in self.rows:
                if sheet['platform']!='PRP' or (team and sheet['team']!=team):continue
                hits=self.printed(sheet['id']).get(key)
                if hits:
                    marks=[dict(handle=handle,text=text,kind='CAD 原文',entity=entity) for handle,text,entity in hits]
                    drawings.append(dict(sheet,marks=marks))
        return dict(drawings=drawings,total=len(drawings),equipment=[],equipmentTotal=0)

    def block_rows(self,term,platform,team,drawing=None,offset=0,limit=80):
        name=term.strip().casefold()
        if not self.blocks or not name or '*' in name or '?' in name or platform not in ('','PRP'):
            return []
        groups=[]
        for sheet,_,_,_ in self.rows:
            if sheet['platform']!='PRP' or (team and sheet['team']!=team) or (drawing and sheet['id']!=drawing):continue
            index=self.blocks(sheet['id'])
            names=index.names.get(name)
            if names:groups.append((sheet,names,index.digest))
        # Show a small preview for each sheet, even when a common block has thousands of placements.
        if not drawing and groups:limit=min(limit,max(2,1000//len(groups)))
        result=[]
        for sheet,names,digest in groups:
            total=sum(len(handles) for _,handles in names)
            marks=[]
            skip=offset
            for original,handles in names:
                if skip<len(handles):
                    marks.extend(dict(text=original,handle=h,entity='INSERT',kind='CAD 块实例')
                                 for h in handles[skip:skip+limit-len(marks)])
                skip=max(0,skip-len(handles))
                if len(marks)==limit:break
            result.append(dict(sheet,marks=marks,markTotal=total,blockName=term.strip(),blockVersion=digest,score=260))
        return result

    def search(self,term,platform,team,*,blocks_only=False,drawing=None,offset=0,limit=80,prepare_marks=None):
        blocks=self.block_rows(term,platform,team,drawing,offset,limit)
        from drawing_marks import query_key, TAG, STATES, SAMPLE_MARKS, exact_spec
        key=query_key(term)
        # A block can have a purely numerical name or share an equipment tag or printed specification.
        # Keep the usual text and equipment hits for those queries, with separate INSERT occurrences.
        overlap=(term.strip().isdecimal() or key in STATES|SAMPLE_MARKS|{'SC'} or TAG.fullmatch(term.strip())
                 or exact_spec(term,key) or bool(key and '"' in term))
        if blocks_only or (blocks and not overlap):
            return dict(drawings=blocks,equipment=[],total=len(blocks),equipmentTotal=0)
        from inch_dimensions import dimension,size_label
        if prepare_marks and not (self.dimensions and (dimension(term.strip()) or size_label(term.strip()))):prepare_marks()
        result=self.match(term,platform,team)
        if blocks:
            sheets={r['id']:r for r in result['drawings']}
            for r in blocks:
                other=sheets.get(r['id'],{}).get('marks',[])
                sheets[r['id']]=dict(r,marks=[*r['marks'],*other],markTotal=r['markTotal']+len(other))
            result=dict(result,drawings=sorted(sheets.values(),key=lambda r:-r['score']),total=len(sheets))
        return dict(result,equipment=result["equipment"][:100])

    def equipment_page(self,term,platform,team,offset,limit):
        if term:
            rows=self.match(term,platform,team)["equipment"]
        else:
            rows=self.inventory(platform,team)[0]
        return dict(equipment=rows[offset:offset+limit],total=len(rows))

    def _text_roles(self,id):
        return {handle:kind for _,_,handle,kind,_,_ in self.marks(id) if kind in {'文字引用','位号文字'}}

    def _extra_equipment(self,id):
        if not self.marks:return []
        return [dict(tag=value,handle=handle,name=kind,occurrence="图符") for _,value,handle,kind,_,is_tag in self.marks(id) if is_tag]

    def equipment_for(self,drawing):
        original=drawing.get("equipment",[])
        if drawing["platform"]!="PRP" or not self.marks:return original
        existing={(e["handle"],normalized(e["tag"]).removeprefix("PRP")) for e in original}
        roles=self.text_roles(drawing["id"])
        original=[dict(e,occurrence=roles[e["handle"]]) if e["handle"] in roles else e for e in original]
        return [*original,*(e for e in self.extra_equipment(drawing["id"]) if (e["handle"],normalized(e["tag"]).removeprefix("PRP")) not in existing)]

    def _search(self,term,platform,team):
        from drawing_marks import TAG, SAMPLE_MARKS, query_key, matches, exact_spec, normalized_query, equipment_prefix
        from valve_query import parse_query
        if (combination:=parse_query(term)) is not None:
            return self.valve_query(combination,platform,team)
        term=normalized_query(term)
        needle=normalized(term)
        number=prepare(term.strip())
        if not CODE_RE.fullmatch(number):number=''
        short_keys=set(drawing_keys(number)) if number else set()
        qualified=number.startswith(('MD','DD-','DWG-','351-4-'))
        mark_query = query_key(term) if self.marks else ''
        if term and not needle and not mark_query:
            return dict(drawings=[],equipment=[],total=0,equipmentTotal=0)
        from prp_annotations import PARAMETER_PREFIX,parameter_key,quantity_key
        from inch_dimensions import dimension,is_invalid_dimension,size_label,suffix_matches
        explicit_size=size_label(term)
        dimension_query=explicit_size or dimension(term)
        if not dimension_query and is_invalid_dimension(term):
            return dict(drawings=[],equipment=[],total=0,equipmentTotal=0)
        field_query=parameter_key(term) or quantity_key(term)
        incomplete_parameter=bool(PARAMETER_PREFIX.match(term) and not field_query)
        if platform=='PRP' and incomplete_parameter:
            return dict(drawings=[],equipment=[],total=0,equipmentTotal=0)
        prefix=equipment_prefix(term)
        component_hits={}
        if self.components and platform in ('','PRP') and re.fullmatch(r'[A-Z\u3400-\u9fff\s]+',term) and re.search(r'[\u3400-\u9fff]',term):
            component_hits=self.components().get(needle,{})
        drawings,items=[],[]
        for d,title,body,equipment in self.rows:
            if (platform and d["platform"]!=platform) or (team and team!=d["team"]):continue
            if d['platform']=='PRP' and incomplete_parameter:continue
            score=100 if not needle or needle in body else fuzz.partial_ratio(needle,title)
            if needle and needle in title:score+=30
            if dimension_query:
                size,suffix=dimension_query
                hits=[]
                if self.dimensions:
                    for code,raw,handle,entity in self.dimensions(d['id']).get(size,()):
                        if suffix_matches(code,suffix) and (not explicit_size or size_label(raw)):
                            hits.append(dict(text=raw,handle=handle,kind='CAD 原文',entity=entity))
                elif self.marks and d['platform']=='PRP':
                    hits=matches(self.marks(d['id']),mark_query,term)
                if hits:drawings.append(dict(d,score=240,marks=hits))
                continue
            if d['platform']=='PRP' and mark_query and (field_query or mark_query=='SC' or mark_query in SAMPLE_MARKS):
                hits=matches(self.marks(d['id']),mark_query,term)
                if hits:drawings.append(dict(d,score=240,marks=hits))
                continue
            for tag,short,search,e in equipment:
                exact = needle in (tag,short) or bool(d["platform"]=="PRP" and mark_query and mark_query==short)
                if needle and (exact or needle in search):
                    if self.marks and d["platform"]=="PRP":
                        role=self.text_roles(d["id"]).get(e["handle"])
                        if role:e=dict(e,occurrence=role)
                    rank=0 if exact else 1 if needle in tag else 2
                    items.append((rank,e))
                    score=max(score,(230,210,200)[rank])
            hits = matches(self.marks(d["id"]), mark_query, term) if mark_query and d["platform"]=="PRP" else []
            symbols=component_hits.get(d['id'])
            if symbols:
                hits=[*hits,*symbols]
            if mark_query and d["platform"]=="PRP":
                existing={(entry["handle"],short) for _,short,_,entry in equipment}
                for e in self.extra_equipment(d["id"]):
                    if prefix and e['name']=='设备' and equipment_prefix(e["tag"])!=prefix:continue
                    tag=normalized(e["tag"])
                    short=tag.removeprefix('PRP')
                    if mark_query in tag and (e["handle"],short) not in existing:
                        rank=0 if mark_query in (tag,short) else 1
                        items.append((rank,dict(e,drawingId=d["id"],drawingTitle=d["title"],team=d["team"],platform=d["platform"])))
                # For printed sizes/specs a punctuation-insensitive catalog substring
                # cannot distinguish 1/2 and 12 inches.
                if not hits and ('"' in term or '″' in term or '/' in term) and needle not in title:continue
            if hits:
                score=max(score,240)
            if number:
                primary,keys,catalog_code=self.drawing_numbers[d["id"]]
                if primary==number or (not qualified and short_keys & keys):
                    score=max(score,360)
                elif catalog_code==number:
                    score=max(score,340)
            if score>=65:
                result=dict(d,score=score)
                if hits:result["marks"]=hits
                if symbols:result["symbolName"]=term
                drawings.append(result)
        if mark_query and any(exact_spec(m["text"],mark_query) for d in drawings for m in d.get("marks",())):
            # A shorter published specification may also be the prefix of another
            # real code, such as LA1CR and LA1CRJ. Prefer its exact occurrences.
            kept=[]
            for d in drawings:
                if d["platform"]=="PRP" or dimension_query:
                    hits=[m for m in d.get("marks",()) if exact_spec(m["text"],mark_query)]
                    if not hits:continue
                    d["marks"]=hits
                kept.append(d)
            drawings=kept
        if TAG.fullmatch(mark_query) and any(rank==0 for rank,_ in items):
            items=[(rank,e) for rank,e in items if rank==0]
        items.sort(key=lambda row:(row[0],row[1].get("occurrence")=="文字引用",row[1]["tag"],row[1]["drawingId"]))
        drawings.sort(key=lambda row:-row["score"])
        return {"drawings":drawings,"equipment":[e for _,e in items],"total":len(drawings),"equipmentTotal":len(items)}
