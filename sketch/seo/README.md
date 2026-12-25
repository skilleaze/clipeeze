# City and service pages

`node seo/build.mjs` writes `/city`, `/city/keyword`, `/services/keyword`, `/locations`, `sitemap-cities.xml` and the robots line.

- `brand.mjs`: facts, words, links
- `services.mjs`: one entry makes one page in every city
- `cities.mjs`: cities in batches. Raise `LIVE_BATCH` by one after writing `note`, `sectors` and `lang` for every city in the next batch
- `city-pages.css`: the look

The build stops on repeated addresses, empty values or a city without its own text. Full plan: the brand's SEO System PDF.
