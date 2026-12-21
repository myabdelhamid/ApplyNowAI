# John Doe — Projects

> Fictional persona used for the ApplyNow AI demo. Not a real person.

## Shipment ETA service (Cargoline, 2024)

Built a Python service that predicts delivery times for parcels from GPS pings and historic route data. It exposes a REST API (FastAPI) used by the customer app and the call centre. Data lives in PostgreSQL with a Redis cache for hot routes. Reduced "where is my parcel" support calls by about 20%.

## Pricing engine rewrite (Cargoline, 2023)

Led the backend part of rewriting the pricing engine from a nightly batch job to an on-demand API. Designed the PostgreSQL schema, wrote the migration plan, and added contract tests so the frontend team could integrate safely. The new API answers quotes in under 200 milliseconds.

## Warehouse slot booker (side project, 2022)

A small web app that lets carriers book loading slots at a warehouse. Python and Django backend, PostgreSQL database, simple JavaScript frontend, deployed with Docker on an AWS EC2 instance. Used by one local warehouse for 6 months.

## Open-source contribution: fastapi-pagination (2023)

Contributed cursor-based pagination support and documentation fixes to an open-source FastAPI library.
