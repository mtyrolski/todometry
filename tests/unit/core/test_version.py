

def test_version_falls_back_to_checkout_metadata(monkeypatch) -> None:
    from importlib.metadata import PackageNotFoundError
    from todometry.core import version

    def unavailable(_distribution):
        raise PackageNotFoundError

    monkeypatch.setattr(version.metadata, "version", unavailable)
    assert version.get_version() == "0.4.1"
