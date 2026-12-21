# Backlog after the POC

Items that matter for the product but are out of scope for the first proof of concept.

## Platform
- Login and multiple companies (Microsoft Entra ID sign-in), permissions per building
- Hosting, CDN and cost estimate for tiles and models
- Licence review of all software and data used (CesiumJS, That Open, IfcOpenShell, PDOK/Kadaster, 3D BAG)

## Data and models
- Version history per IFC file, compare versions, change notifications
- Source connectors: Autodesk Forma (APS Data Management API + webhooks) and SharePoint (Microsoft Graph delta queries + change notifications)
- IFC validation report on upload (missing names, empty property sets, georeferencing problems)
- Full IFC4.3 / infrastructure support (roads, bridges)
- Write placement back as `IfcMapConversion` on export
- Accurate RDNAPTRANS grid transformation in the browser
- Better shell detection and hierarchical LOD (HLOD) for very large models

## User interface
- Configurable info-card fields and property-set mapping
- Building filters (status, phase, company)
- Measuring, section planes, BCF issues in the detail viewer
- Optional higher-detail base layers (3D BAG LoD2.2, aerial mesh)
- Dutch translation
