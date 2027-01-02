# Tests

## How to run

```
pip install -r requirements_test.txt
ruff check custom_components tests
pytest -q
```

## An invented plant

`synthetic.py` computes what panels would deliver under a given sun and sky,
and `conftest.py` feeds that to invented sensors. A test therefore knows the
right answer: it puts in 700 W/m² of sun and expects to get 700 back.

There are **no recorded readings** in this repo and none may be added
(ADR-0002): a power curve plus a horizon gives away where a house stands. The
suite never touches the network.

## Fixtures

- `fixtures/open_meteo_forecast.json`: **not** cut from a real answer. The
  agent that wrote it had no network access, so it was built from the shape
  measured in `docs/upstream.md` (section Open-Meteo): the header keys of a
  real answer, `minutely_15_units`, and twelve rows of `minutely_15` with
  unix-second timestamps 15 minutes apart. `latitude`, `longitude` and
  `elevation` are those of the invented plant in `synthetic.py`; the radiation
  values are an invented morning ramp. Replace it with a trimmed real answer
  (same place values) when someone has run the request of ADR-0006.
- `fixtures/open_meteo_past.json`: cut from a real answer to the request of
  ADR-0014 with `best_match`, asked on 2027-01-02 for June 2026 at the
  place of the invented plant (the Royal Observatory). Kept are the header and
  the 48 rows of 20 and 21 June.
- `fixtures/store_v1.json`: a `.storage` file of v0.1.0-beta.1 (store version
  1), invented on purpose (issue #60): it is what `_data_to_save()` wrote
  after the plant of `conftest.py` ran two clear days (two invented sunny
  days in June 2026, Europe/London, Open-Meteo patched with the `sky()` of
  `test_forecast_sensors.py`, an hourly station at 95 % of the twin), at
  midnight UTC. Trimmed to six bins per shading map and the last eight
  forecast intervals, station buckets and hours. A real store would give
  away the house (ADR-0002). `test_store.py` loads it: a change
  that cannot read it any more breaks every installation that has one. It has
  no `light_model`, so shading, weak panels and calibration start over (#76).

`test_engine_*` run without Home Assistant in milliseconds; start there when
you change the calculation.
