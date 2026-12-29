import React from "react";
import {createRoot} from "react-dom/client";
import {OzonDescriptionDraft} from "../../src/pages/OzonCatalogSync";
import OzonCardEditPilot from "../../src/pages/OzonCardEditPilot";
import OzonCatalogPilot from "../../src/pages/OzonCatalogPilot";
import OzonApiDiagnostics from "../../src/pages/OzonApiDiagnostics";
import YandexMarketPage from "../../src/pages/YandexMarketPage";
const root=createRoot(document.getElementById("root")!);
root.render(<main style={{display:"grid",gridTemplateColumns:"minmax(0,1fr)",gap:10}}>
<section id="desc"><OzonDescriptionDraft article="sal-001" snapshot={{description:{description:"Fixture"}}} showLegacyTest/></section>
<section id="edit"><OzonCardEditPilot localId="12345678-1234-4234-8234-123456789abc"/></section>
<section id="photos"><OzonCatalogPilot/></section>
<section id="probe"><OzonApiDiagnostics from="2026-12-01" to="2026-12-20"/></section>
<section id="market"><YandexMarketPage/></section>
</main>);
