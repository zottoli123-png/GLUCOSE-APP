export const mealTypes = ["Breakfast","Lunch","Dinner","Snack","Drink"];
const precision = value => Number(value.toFixed(3));

export function foodItem({food,portion,source,carbs,servings}) {
    const name=food.trim(), amount=portion.trim();
    if(!name && !amount) throw Error("Describe the food or the amount you ate.");
    if(!["", "Entered total", "Estimate", "Package label"].includes(source)) throw Error("Choose a carb source.");
    if(!source) return {food:name,portion:amount};
    const number=(text,label,limit,minimum=0)=>{
        const value=Number(text);
        if(!/^\d+(\.\d+)?$/.test(text) || value<minimum || value>limit) throw Error("Check "+label+".");
        return value;
    };
    const grams=number(carbs,"carb grams",5000);
    if(source==="Package label"){
        const count=number(servings,"servings eaten",100,0.001);
        return {food:name,portion:amount,source,carbs:grams,servings:count,total:precision(grams*count)};
    }
    return {food:name,portion:amount,source,carbs:grams,total:grams};
}
export function foodSummary(item) {
    const text=[item.food,item.portion].filter(Boolean).join(" · ");
    if(item.total==null) return text+" · carbs unknown";
    const basis=item.source==="Package label"
        ? item.carbs+" g/serving × "+item.servings+" servings, package label"
        : item.source.toLowerCase();
    return text+" · "+item.total+" g carbs ("+basis+")";
}
export function linkedCarbs(meal,entries) {
    return meal.linkedCarbsId && entries.find(e=>e.id===meal.linkedCarbsId && e.kind==="Carbs");
}
export function mealSummary(meal,entries=[]) {
    const foods=meal.foods.map(foodSummary);
    const linked=linkedCarbs(meal,entries);
    if(linked) foods.push("Meal carb total: "+linked.values[0]+" g (linked Carb entry)");
    return foods.join("; ");
}
export function dailyCarbs(entries,start,end) {
    const sameDay=entries.filter(e=>e.measuredAt>=start && e.measuredAt<end);
    const meals=sameDay.filter(e=>e.kind==="Meal");
    const linkedIds=new Set(entries.filter(e=>e.kind==="Meal").map(e=>e.linkedCarbsId).filter(Boolean));
    let grams=0, count=0, incomplete=0;
    for(const meal of meals){
        const linked=linkedCarbs(meal,entries);
        const items=meal.foods.filter(item=>Number.isFinite(item.total));
        if(linked){ grams+=linked.values[0]; count++; continue; }
        if(items.length){ grams+=items.reduce((sum,item)=>sum+item.total,0); count++; }
        if(items.length!==meal.foods.length) incomplete++;
    }
    for(const carb of sameDay.filter(e=>e.kind==="Carbs" && !linkedIds.has(e.id))){
        if(Number.isFinite(carb.values[0])) { grams+=carb.values[0]; count++; }
    }
    return {grams:precision(grams),count,incomplete};
}
export function nearbyChecks(meal,points) {
    let before, after;
    const window=3*3600;
    for(const point of points){
        const delta=point.measuredAt-meal.measuredAt;
        if(delta<0 && delta>=-window && (!before || point.measuredAt>before.measuredAt)) before=point;
        if(delta>=0 && delta<=window && (!after || point.measuredAt<after.measuredAt)) after=point;
    }
    return [before,after].filter(Boolean);
}
