"""The calculation core of Bright Side.

Pure Python, standard library only: nothing in this package imports Home
Assistant (ADR-0002, guarded by tests/test_engine_is_pure.py). Everything
here works on numbers and dataclasses, so it can be tested and replayed
against recorded data without a running Home Assistant.

Conventions used throughout: azimuth in degrees clockwise from north
(0 = N, 90 = E, 180 = S, 270 = W), tilt in degrees from horizontal
(0 = flat, 90 = wall), power in W, irradiance in W/m².
"""
