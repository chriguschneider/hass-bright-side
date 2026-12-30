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

`test_engine_*` run without Home Assistant in milliseconds; start there when
you change the calculation.
