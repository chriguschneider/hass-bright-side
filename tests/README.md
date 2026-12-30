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

`test_engine_*` run without Home Assistant in milliseconds; start there when
you change the calculation.
