import assert from "node:assert/strict";
import test from "node:test";
import {blank, dates, importGlucose, csv, kinds} from "../dist/model.mjs";
import {createVault, seal, unlock} from "../dist/vault.mjs";

const fixture="measured_at,glucose,unit,source\n2026-11-22T14:00:00Z,123,mg/dL,Test meter";
const passphrase="local synthetic sample passphrase";

test("all record types and Swift Date epoch",()=>{
    assert.equal(Object.keys(kinds).length,14);
    assert.equal(dates.encode("2001-01-01T00:00:00Z"),0);
    assert.equal(dates.decode(0).toISOString(),"2001-01-01T00:00:00.000Z");
});

test("repeat imports are idempotent without eliminating an independent reading",()=>{
    const first=importGlucose(fixture,[]).added;
    assert.equal(first.length,1);
    assert.equal(importGlucose(fixture,first).duplicates,1);
    assert.equal(importGlucose(fixture.replace("Test meter","Second meter"),first).added.length,1);
});

test("invalid unit, absent time zone and trailing malformed row fail the import",()=>{
    assert.throws(()=>importGlucose(fixture.replace("mg/dL","mg"),[]),/CSV row/);
    assert.throws(()=>importGlucose(fixture.replace("00Z","00"),[]),/CSV row/);
    assert.throws(()=>importGlucose(fixture+"\n,42,mg/dL,Test",[]),/CSV row/);
});

test("CSV neutralizes spreadsheet formulas and quotes multiline notes",()=>{
    const [entry]=importGlucose(fixture,[]).added;
    const out=csv([{...entry,notes:'  =1+1\n"test"'}],false);
    assert.match(out,/"'  =1\+1\n""test"""/);
});

test("vault round trips and refuses wrong passphrases, tampering and another identity",async()=>{
    const journal=blank("Sample journal");
    const {envelope,key}=await createVault(passphrase,journal);
    assert.ok(!JSON.stringify(envelope).includes(journal.name));
    assert.deepEqual((await unlock(envelope,passphrase)).journal,journal);
    await assert.rejects(unlock(envelope,"wrong phrase"),/could not be verified/);
    await assert.rejects(unlock({...envelope,id:crypto.randomUUID()},passphrase),/could not be verified/);
    const first=envelope.sealed[0]==="A"?"B":"A";
    await assert.rejects(unlock({...envelope,sealed:first+envelope.sealed.slice(1)},passphrase),/could not be verified/);
    assert.notEqual((await seal(envelope,key,journal)).sealed,envelope.sealed);
});

test("meal portions work without carbs, and labels keep the inputs used for the calculation",async()=>{
    const {foodItem,foodSummary}=await import("../dist/meals.mjs");
    const unknown=foodItem({food:" Pizza ",portion:"2 slices",source:"",carbs:"",servings:""});
    assert.deepEqual(unknown,{food:"Pizza",portion:"2 slices"});
    assert.match(foodSummary(unknown),/carbs unknown/);
    const labeled=foodItem({food:"Rice",portion:"",source:"Package label",carbs:"24",servings:"1.5"});
    assert.equal(labeled.total,36);
    assert.match(foodSummary(labeled),/24 g\/serving × 1.5 servings, package label/);
    assert.equal(foodItem({food:"Tea",portion:"",source:"Entered total",carbs:"0",servings:""}).total,0);
    assert.throws(()=>foodItem({food:"Rice",portion:"",source:"Package label",carbs:"12",servings:""}),/servings/);
});

test("linked legacy carbs count once and incomplete meals keep an unknown amount",async()=>{
    const {dailyCarbs}=await import("../dist/meals.mjs");
    const legacy={kind:"Carbs",id:"legacy",measuredAt:3,values:[45]};
    const meal={kind:"Meal",id:"meal",measuredAt:4,foods:[{food:"Pizza",total:25}],linkedCarbsId:"legacy"};
    const snack={kind:"Meal",id:"snack",measuredAt:5,foods:[{food:"Crackers",total:8},{food:"Dip"}]};
    assert.deepEqual(dailyCarbs([legacy,meal,snack],0,10),{grams:53,count:2,incomplete:1});
    assert.deepEqual(dailyCarbs([meal,snack],0,10),{grams:33,count:2,incomplete:1});
    assert.deepEqual(dailyCarbs([legacy,snack],0,10),{grams:53,count:2,incomplete:1});
});

test("graph context uses only nearby recorded checks",async()=>{
    const {nearbyChecks}=await import("../dist/meals.mjs");
    const meal={measuredAt:20000};
    const before={measuredAt:19900},after={measuredAt:20100};
    assert.deepEqual(nearbyChecks(meal,[after,{measuredAt:0},before,{measuredAt:18000}]),[before,after]);
    assert.deepEqual(nearbyChecks(meal,[{measuredAt:0}]),[]);
});

test("a web backup with no meals or favorites remains readable and preserves old records when adding a meal",async()=>{
    const old=blank("Legacy");
    delete old.mealFavorites;
    old.entries=[{id:"legacy",kind:"Carbs",values:[42],measuredAt:10,recordedAt:20,detail:"Snack"}];
    const {envelope,key}=await createVault(passphrase,old);
    const restored=(await unlock(envelope,passphrase)).journal;
    assert.deepEqual(restored,old);
    const meal={id:"new",kind:"Meal",measuredAt:30,recordedAt:31,values:[],detail:"Lunch",foods:[{food:"Soup",portion:"1 cup"}]};
    const next={...blank(old.name),...restored,entries:[...restored.entries,meal]};
    const updated=await seal(envelope,key,next);
    assert.deepEqual((await unlock(updated,passphrase)).journal.entries[0],old.entries[0]);
    assert.match(csv([meal],false,next.entries),/Soup · 1 cup · carbs unknown/);
});

test("symptoms are optional, distinct from an explicit absence, and included in exports",async()=>{
    const {symptomSummary}=await import("../dist/model.mjs");
    const reading={id:"reading",kind:"Glucose",values:[112],measuredAt:10,recordedAt:11};
    assert.equal(symptomSummary(reading),"");
    assert.equal(symptomSummary({...reading,symptoms:["No symptoms"]}),"No symptoms");
    const updated={...reading,symptoms:["Headache","Shaky or jittery","Nausea"]};
    assert.equal(symptomSummary(updated),"Headache; Shaky or jittery; Nausea");
    assert.match(csv([updated],false),/Notes,Symptoms\r\n[^\n]*"Headache; Shaky or jittery; Nausea"/);
    const {envelope}=await createVault(passphrase,{...blank("Clinical journal"),entries:[reading,updated]});
    assert.deepEqual((await unlock(envelope,passphrase)).journal.entries,[reading,updated]);
});

test("meal symptoms are optional and included in the existing export column",async()=>{
    const {symptomSummary}=await import("../dist/model.mjs");
    const meal={id:"old-meal",kind:"Meal",measuredAt:10,recordedAt:11,values:[],foods:[{food:"Soup",portion:"1 cup"}]};
    assert.equal(symptomSummary(meal),"");
    const updated={...meal,symptoms:["Headache","Nausea"]};
    assert.equal(symptomSummary(updated),"Headache; Nausea");
    assert.match(csv([updated],false),/Notes,Symptoms\r\n[^\n]*"Headache; Nausea"/);
});
