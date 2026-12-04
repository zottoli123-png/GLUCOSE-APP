const checkInterval = 60_000;

export async function setupUpdates(isBusy, onUnavailable) {
    const serviceWorker=navigator.serviceWorker;
    if(!serviceWorker) return;
    const banner=document.querySelector("#appUpdate");
    const status=banner.querySelector("[role=status]");
    const button=banner.querySelector("button");
    let controller=serviceWorker.controller;
    let outdated=false;
    let requested=false;
    let activationTimer;
    let lastChecked=0;
    let registration;

    function renderReady(message="An update is ready.") {
        banner.hidden=false;
        status.textContent=message;
        button.disabled=false;
    }
    function canReload() {
        if(isBusy() || document.querySelector("dialog[open]")) return false;
        return ![...document.querySelectorAll("main form input, main form textarea, main form select")].some(field=>{
            if(field.type==="file") return Boolean(field.files?.length);
            if(field.type==="checkbox"||field.type==="radio") return field.checked!==field.defaultChecked;
            if(field.tagName==="SELECT"){
                if(field.form?.id==="gate" && field.name==="profile") return false;
                const options=[...field.options];
                const defaultIndex=options.findIndex(option=>option.defaultSelected);
                return field.selectedIndex!==(defaultIndex<0?0:defaultIndex);
            }
            return field.value!==field.defaultValue;
        });
    }
    function reloadWhenSafe() {
        if(!canReload()){
            renderReady("Finish or cancel your entry, then reload.");
            return;
        }
        button.disabled=true;
        window.location.reload();
    }
    function showWaiting() {
        if(!requested && serviceWorker.controller && (registration.waiting || outdated)) renderReady();
    }

    serviceWorker.addEventListener("controllerchange",()=>{
        const next=serviceWorker.controller;
        const changed=controller && next && next!==controller;
        controller=next;
        if(!changed) return;
        outdated=true;
        if(!requested){ renderReady(); return; }
        clearTimeout(activationTimer);
        requested=false;
        reloadWhenSafe();
    });

    try { registration=await serviceWorker.register("./sw.js",{updateViaCache:"none"}); }
    catch { onUnavailable(); return; }

    function watchInstall() {
        const worker=registration.installing;
        if(worker) worker.addEventListener("statechange",showWaiting);
    }
    registration.addEventListener("updatefound",watchInstall);
    watchInstall();
    showWaiting();

    button.onclick=()=>{
        if(!canReload()){
            renderReady("Finish or cancel your entry, then reload.");
            return;
        }
        if(outdated){ reloadWhenSafe(); return; }
        const waiting=registration.waiting;
        if(!waiting) { banner.hidden=true; return; }
        requested=true;
        button.disabled=true;
        status.textContent="Applying update…";
        activationTimer=setTimeout(()=>{
            requested=false;
            renderReady("The update is taking longer than expected. Try Reload app again.");
        },12_000);
        waiting.postMessage({type:"ACTIVATE_GLUCOSE_UPDATE"});
    };

    function check() {
        if(document.hidden || !navigator.onLine || Date.now()-lastChecked<checkInterval) return;
        lastChecked=Date.now();
        registration.update().catch(()=>{});
        showWaiting();
    }
    document.addEventListener("visibilitychange",check);
    window.addEventListener("focus",check);
    window.addEventListener("pageshow",check);
    window.addEventListener("online",()=>{
        lastChecked=0;
        check();
    });
    check();
}
