import {mealSummary} from "./meals.mjs";

export const kinds = {
    "Glucose":[1,["Glucose (mg/dL)"]],
    "Weight":[1,["Weight (lb)"]],
    "Blood pressure":[2,["Systolic (mmHg)","Diastolic (mmHg)","Heart rate (bpm)"]],
    "Insulin":[1,["Amount (units)"],"Insulin name"],
    "Lab A1C":[1,["Lab A1C (%)"]],
    "Medication":[0,["Amount"],"Medication name"],
    "Oxygen":[1,["SpO₂ (%)","Heart rate (bpm)"]],
    "Temperature":[1,["Temperature (°F)"]],
    "Exercise":[0,["Duration (min)"],"Activity"],
    "Ketones":[1,["Blood ketones (mmol/L)"]],
    "Carbs":[1,["Carbs (g)","Fat (g)","Fiber (g)","Sugar (g)","Protein (g)","Calories (kcal)"],"Food"],
    "Note":[0,[]],
    "Meal":[0,[]],
    "INR":[1,["INR"]]
};
export const noSymptoms = "No symptoms";
export const symptomOptions = [
    "Headache","Migraine","Weakness","Shaky or jittery","Lightheaded","Dizzy",
    "Nausea","Sweating","Unusual hunger","Fatigue or sleepiness","Racing heartbeat",
    "Blurred vision","Trouble concentrating","Confusion","Irritability",
    "Unusual thirst","Dry mouth","Frequent urination","Stomach pain","Vomiting","Other"
];
export function symptomSummary(entry) {
    return (entry.kind==="Glucose" || entry.kind==="Meal") && Array.isArray(entry.symptoms) ? entry.symptoms.join("; ") : "";
}
export const dates = {
    encode: date => new Date(date).getTime()/1000-978307200,
    decode: value => new Date((value+978307200)*1000),
    local: date => new Date(date.getTime()-date.getTimezoneOffset()*60000).toISOString().slice(0,16)
};
export const dose = kind => ["Insulin","Medication"].includes(kind);
export const units = (kind,mmol,index) => kind==="Glucose" && mmol ? "Glucose (mmol/L)" : kinds[kind][1][index];
export const factor = (kind,mmol) => kind==="Glucose" && mmol ? 18.0182 : 1;
export function summary(entry,mmol,entries) {
    if(entry.kind==="Meal") return mealSummary(entry,entries);
    return entry.values.flatMap((value,index)=>{
        if (value == null || !units(entry.kind,mmol,index)) return [];
        const formatted = Number((value/factor(entry.kind,mmol)).toFixed(3));
        return entry.kind==="Medication" ? formatted+" "+entry.unit : units(entry.kind,mmol,index)+": "+formatted;
    }).join(" · ");
}
export function blank(name) {
    return {schema:1,name,useMMOL:false,carePlan:"",visitQuestions:"",refillNotes:"",entries:[],
        tags:["Fasting","Before a meal","After a meal","Before bed","Exercise"],reminders:[],templates:[],supplies:[],mealFavorites:[],prefs:{}};
}
export function exportDateRange(journal, from, through, generatedAt=new Date()) {
    const localDay=value=>{
        if(!/^\d{4}-\d{2}-\d{2}$/.test(value)) throw Error("Choose valid start and end dates.");
        const date=new Date(value+"T00:00:00");
        if(!Number.isFinite(date.getTime()) || dates.local(date).slice(0,10)!==value) throw Error("Choose valid start and end dates.");
        return date;
    };
    const start=localDay(from),end=localDay(through);
    if(end<start) throw Error("The end date must be on or after the start date.");
    end.setDate(end.getDate()+1);
    const selected=journal.entries.filter(entry=>Number.isFinite(entry.measuredAt) && entry.measuredAt>=dates.encode(start) && entry.measuredAt<dates.encode(end)).slice().sort((a,b)=>a.measuredAt-b.measuredAt);
    const counts={};
    const entries=selected.map(entry=>{
        counts[entry.kind]=(counts[entry.kind]||0)+1;
        return {measuredAtISO:dates.decode(entry.measuredAt).toISOString(),
            recordedAtISO:Number.isFinite(entry.recordedAt)?dates.decode(entry.recordedAt).toISOString():null,
            description:summary(entry,journal.useMMOL,journal.entries),record:structuredClone(entry)};
    });
    return {format:"glucose-journal-readable-export",version:1,generatedAt:generatedAt.toISOString(),
        profile:journal.name,range:{from,through,timeZone:Intl.DateTimeFormat().resolvedOptions().timeZone || "device local time",inclusive:true},
        units:{glucoseStored:"mg/dL",glucoseDisplay:journal.useMMOL?"mmol/L":"mg/dL",timestamps:"ISO 8601 UTC; record timestamps use seconds since 2001-01-01 UTC"},
        summary:{totalEntries:entries.length,countsByType:counts},entries};
}
export function fromCSV(text) {
    const rows = [];
    let row = [], value = "", quoted = false;
    for(let i=0;i<text.length;i++){
        const char = text[i];
        if(quoted){
            if(char==='"' && text[i+1]==='"'){value+='"';i++;}
            else if(char==='"') quoted=false;
            else value+=char;
        } else if(char==='"' && !value) quoted=true;
        else if(char===','){row.push(value);value="";}
        else if(char==='\n'){row.push(value.replace(/\r$/,""));rows.push(row);row=[];value="";}
        else value+=char;
    }
    if(quoted) throw Error("CSV has an unclosed quoted field.");
    if(row.length || value) rows.push([...row,value.replace(/\r$/,"")]);
    return rows;
}
export function importGlucose(text, existing) {
    const [headers,...rows]=fromCSV(text.replace(/^\uFEFF/,""));
    const required=["measured_at","glucose","unit","source"];
    if(!headers || !required.every(name=>headers.includes(name))) throw Error("CSV needs measured_at, glucose, unit, source.");
    const index=name=>headers.indexOf(name);
    const fingerprint=entry=>JSON.stringify([entry.measuredAt,entry.values[0],entry.source]);
    const seen=new Set(existing.filter(entry=>entry.kind==="Glucose" && entry.source).map(fingerprint));
    const added=[];
    let duplicates=0;
    for(const [i,row] of rows.entries()){
        if(row.every(cell=>!cell.trim())) continue;
        const raw=row[index("measured_at")]?.trim() || "";
        const measuredAt=dates.encode(raw);
        const unit=row[index("unit")]?.trim();
        const glucose=row[index("glucose")]?.trim();
        const source=row[index("source")]?.trim();
        if (!/^\d{4}-\d\d-\d\dT\d\d:\d\d.*(?:Z|[+-]\d\d:\d\d)$/i.test(raw) ||
            !Number.isFinite(measuredAt) || !["mg/dL","mmol/L"].includes(unit) ||
            !/^\d+(?:\.\d+)?$/.test(glucose??"") || Number(glucose)<=0 || Number(glucose)>100000 ||
            !source || source.length>100) throw Error("Check date, glucose, unit and source on CSV row "+(i+2)+".");
        const entry={id:crypto.randomUUID(),kind:"Glucose",measuredAt,recordedAt:dates.encode(new Date()),
            values:[Number(glucose)*(unit==="mmol/L"?18.0182:1)],source,originalValue:Number(glucose),originalUnit:unit,
            detail:"",unit:"",notes:"",tag:"",doseStatus:"Unsure"};
        const key=fingerprint(entry);
        if(seen.has(key)){duplicates++;continue;}
        seen.add(key);added.push(entry);
    }
    return {added,duplicates};
}
// A report is lossy; reject unsupported rows instead of inventing clinical data.
export function importJournalCSV(text, existing) {
    const [headers,...rows]=fromCSV(text.replace(/^\uFEFF/,""));
    const expected=["ID","Type","Measured at","Recorded at","Source","Name","Status","Tag","Values","Notes","Symptoms"];
    if(!headers || !expected.every(name=>headers.includes(name))) throw Error("This is not a supported Glucose Journal report CSV.");
    const seen=new Set(existing.map(entry=>String(entry.id).toLowerCase()));
    const added=[]; let duplicates=0;
    const field=(row,name)=>row[headers.indexOf(name)] ?? "";
    for(const [index,row] of rows.entries()) {
        if(row.every(cell=>!cell.trim())) continue;
        const fail=()=>{throw Error("CSV row "+(index+2)+" cannot be safely imported. No entries were saved.");};
        if(row.length!==headers.length) fail();
        const id=field(row,"ID").trim(),kind=field(row,"Type").trim();
        if(!/^[\da-f]{8}(-[\da-f]{4}){3}-[\da-f]{12}$/i.test(id)) fail();
        if(seen.has(id.toLowerCase())) {duplicates++;continue;}
        const time=name=>{const value=field(row,name);if(!/^\d{4}-\d\d-\d\dT\d\d:\d\d.*(?:Z|[+-]\d\d:\d\d)$/i.test(value) || !Number.isFinite(dates.encode(value))) fail();return dates.encode(value);};
        const entry={id,kind,measuredAt:time("Measured at"),recordedAt:time("Recorded at"),source:field(row,"Source"),detail:field(row,"Name"),doseStatus:field(row,"Status")||"Unsure",tag:field(row,"Tag"),notes:field(row,"Notes"),unit:"",values:[]};
        const value=field(row,"Values");
        if(kind==="Glucose" || kind==="Weight") {
            const match=value.match(kind==="Glucose" ? /^Glucose \((mg\/dL|mmol\/L)\): (\d+(?:\.\d+)?)$/ : /^Weight \(lb\): (\d+(?:\.\d+)?)$/);
            if(!match) fail();
            const number=Number(match[kind==="Glucose"?2:1]);
            if(!Number.isFinite(number)||number<=0) fail();
            entry.values=[kind==="Glucose" && match[1]==="mmol/L"?number*18.0182:number];
        } else if(kind==="Meal") {
            // Reports flatten food data; retain the source and only split the common unknown-carb format.
            entry.importedMealSummary=value;
            const parts=value.split("; ");
            entry.foods=value && parts.every(item=>item.endsWith(" · carbs unknown")) ? parts.map(item=>{
                const fields=item.slice(0,-" · carbs unknown".length).split(" · ");
                return {food:fields.shift(),portion:fields.join(" · ")};
            }) : value ? [{food:value,portion:""}] : [];
        } else if(kind!=="Note" || value) fail();
        const symptoms=field(row,"Symptoms");
        if(symptoms) entry.symptoms=symptoms.split("; ").filter(Boolean);
        seen.add(id.toLowerCase());added.push(entry);
    }
    return {added,duplicates};
}
export function csv(entries,mmol,journalEntries=entries) {
    const cell = data => {
        let value=String(data ?? "");
        if(/^[\s\uFEFF]*[=+@-]/.test(value)) value="'"+value;
        return '"'+value.replaceAll('"','""')+'"';
    };
    const rows=entries.map(entry=>[entry.id,entry.kind,dates.decode(entry.measuredAt).toISOString(),
        dates.decode(entry.recordedAt).toISOString(),entry.source||"Manual",entry.detail,dose(entry.kind)?entry.doseStatus:"",
        entry.tag,summary(entry,mmol,journalEntries),entry.notes,symptomSummary(entry)].map(cell).join(","));
    return ["ID,Type,Measured at,Recorded at,Source,Name,Status,Tag,Values,Notes,Symptoms",...rows].join("\r\n")+"\r\n";
}

