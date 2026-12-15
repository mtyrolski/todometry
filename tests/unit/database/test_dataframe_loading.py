import datetime as dt
from collections.abc import Sequence
from typing import NamedTuple, cast

import pytest

import todometry.database.dataframe as dataframe_module
from tests.factories import make_project
from todometry.core.types import Event, EventEntry, Project
from todometry.database.base import Database


class ProjectSpec(NamedTuple):
    id: str
    name: str
    archived: bool
    parent_id: str | None = None
    root_id: str | None = None


class LoadCase(NamedTuple):
    projects: Sequence[ProjectSpec]
    event_project_id: str
    adjustments: dict[str, str]
    archived_parents: set[str]
    expected_name: str
    expected_id: str | None
    individual: dict[str, dataframe_module.ProjectIdRule] | None = None


def _project(spec: ProjectSpec) -> Project:
    return make_project(
        project_id=spec.id,
        name=spec.name,
        parent_id=spec.parent_id,
        v2_id=spec.id,
        v2_parent_id=spec.parent_id,
        is_archived=spec.archived,
    )


def _event(project_id: str) -> Event:
    return Event(
        event_entry=EventEntry(
            id=f"event-{project_id}",
            object_type="item",
            object_id=f"task-{project_id}",
            event_type="completed",
            event_date="2024-02-01T12:00:00Z",
            parent_project_id=project_id,
            parent_item_id=f"task-{project_id}",
            initiator_id="user-1",
            extra_data={"content": "Finish the thing"},
            extra_data_id=f"extra-{project_id}",
            v2_object_id=f"task-{project_id}",
            v2_parent_item_id=f"task-{project_id}",
            v2_parent_project_id=project_id,
        ),
        id=f"event-{project_id}",
        date=dt.datetime(2024, 2, 1, 12, 0, 0),
    )


def _load_adjusted_activity(
    monkeypatch: pytest.MonkeyPatch,
    specs: Sequence[ProjectSpec],
    event_project_ids: Sequence[str],
    adjustments: dataframe_module.ProjectAdjustments,
):
    projects = {spec.id: _project(spec) for spec in specs}
    active = [projects[spec.id] for spec in specs if not spec.archived]
    archived = [projects[spec.id] for spec in specs if spec.archived]

    class _FakeCache:
        class _ActivityStore:
            @staticmethod
            def load():
                return {_event(project_id) for project_id in event_project_ids}

        def __init__(self) -> None:
            self.activity = self._ActivityStore()

    class _FakeDatabase:
        @staticmethod
        def fetch_mapping_project_id_to_root():
            return {spec.id: projects[spec.root_id or spec.id] for spec in specs}

        @staticmethod
        def fetch_projects(include_tasks: bool = False):
            _ = include_tasks
            return active

        @staticmethod
        def fetch_archived_projects():
            return archived

    monkeypatch.setattr(dataframe_module, "Cache", _FakeCache)
    monkeypatch.setattr(
        dataframe_module, "load_project_adjustments", lambda: adjustments
    )
    return dataframe_module.load_activity_data(cast(Database, _FakeDatabase()))


@pytest.mark.parametrize(
    ("case"),
    [
        pytest.param(
            LoadCase(
                projects=[
                    ProjectSpec("old-health", "OldHealth", True),
                    ProjectSpec("active-health", "Health", False),
                    ProjectSpec("archived-health", "Health", True),
                ],
                event_project_id="old-health",
                adjustments={"OldHealth": "Health"},
                archived_parents=set(),
                expected_name="Health",
                expected_id="active-health",
            ),
            id="prefers-active-root-id-for-adjusted-target",
        ),
        pytest.param(
            LoadCase(
                projects=[
                    ProjectSpec("old-project", "OldRoot", True),
                    ProjectSpec("archived-backlog-a", "backlog", True),
                    ProjectSpec("archived-backlog-b", "backlog", True),
                ],
                event_project_id="old-project",
                adjustments={"OldRoot": "backlog"},
                archived_parents=set(),
                expected_name="backlog",
                expected_id="old-project",
            ),
            id="keeps-original-root-id-for-ambiguous-adjusted-target",
        ),
        pytest.param(
            LoadCase(
                projects=[
                    ProjectSpec("archived-root", "OldRoot", True),
                    ProjectSpec("deepflare", "Deepflare", True, "archived-root"),
                    ProjectSpec(
                        "deepflare-child", "Deepflare Child", True, "deepflare"
                    ),
                ],
                event_project_id="deepflare-child",
                adjustments={"Deepflare Child": "Deepflare"},
                archived_parents={"Deepflare"},
                expected_name="Deepflare",
                expected_id="deepflare",
            ),
            id="maps-archived-child-to-promoted-parent",
        ),
        pytest.param(
            LoadCase(
                projects=[
                    ProjectSpec("archived-root", "OldRoot", True),
                    ProjectSpec("deepflare", "Deepflare", True, "archived-root"),
                ],
                event_project_id="deepflare",
                adjustments={},
                archived_parents={"Deepflare"},
                expected_name="Deepflare",
                expected_id="deepflare",
            ),
            id="uses-promoted-parent-for-direct-archived-tasks",
        ),
        pytest.param(
            LoadCase(
                projects=[
                    ProjectSpec("archived-root", "OldRoot", True),
                    ProjectSpec("deepflare", "DeepFlare", True, "archived-root"),
                    ProjectSpec("experiment", "HLA-BERT2", True, "deepflare"),
                    ProjectSpec("experiment-child", "Evaluation", True, "experiment"),
                ],
                event_project_id="experiment-child",
                adjustments={"DeepFlare": "deepflare"},
                archived_parents={"deepflare"},
                expected_name="deepflare",
                expected_id=None,
            ),
            id="maps-archived-descendant-via-ancestor-adjustment",
        ),
        pytest.param(
            LoadCase(
                projects=[
                    ProjectSpec("academy", "Academy", False),
                    ProjectSpec(
                        "deep-mhc-flare", "DeepMhcFlare", False, "academy", "academy"
                    ),
                    ProjectSpec("deepflare", "deepflare", True),
                ],
                event_project_id="deep-mhc-flare",
                adjustments={"DeepMhcFlare": "deepflare"},
                archived_parents={"deepflare"},
                expected_name="Academy",
                expected_id="academy",
            ),
            id="does-not-map-active-child-via-archived-adjustment",
        ),
        pytest.param(
            LoadCase(
                projects=[
                    ProjectSpec("work", "Work", False),
                    ProjectSpec("child", "Current", False, "work", "work"),
                    ProjectSpec("leaf", "Leaf", False, "child", "work"),
                    ProjectSpec("archived-a", "Archive", True),
                    ProjectSpec("archived-b", "Archive", True, "work", "work"),
                ],
                event_project_id="leaf",
                adjustments={"Archive": "Work"},
                archived_parents=set(),
                expected_name="Archive · archived-b",
                expected_id="archived-b",
                individual={
                    "archived-b": {"targetId": "archived-b", "targetName": "Archive"},
                    "child": {"targetId": "archived-b", "targetName": "Archive"},
                },
            ),
            id="individually-maps-active-branch-to-selected-archived-name-twin",
        ),
    ],
)
def test_load_activity_data_root_adjustments(
    monkeypatch: pytest.MonkeyPatch, case: LoadCase
) -> None:
    df = _load_adjusted_activity(
        monkeypatch,
        case.projects,
        (case.event_project_id,),
        dataframe_module.ProjectAdjustments(
            case.adjustments, sorted(case.archived_parents), case.individual or {}
        ),
    )

    assert len(df) == 1
    assert df.iloc[0]["root_project_name"] == case.expected_name
    if case.expected_id is not None:
        assert df.iloc[0]["root_project_id"] == case.expected_id


def test_activity_reports_and_hierarchy_agree_on_partial_project_mapping(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    projects = [
        ProjectSpec("work", "Work", False),
        ProjectSpec("child", "Current", False, "work", "work"),
        ProjectSpec("leaf", "Leaf", False, "child", "work"),
        ProjectSpec("active-archive", "Archive", False),
        ProjectSpec("archive-a", "Archive", True),
        ProjectSpec("archive-b", "Archive", True, "work", "work"),
        ProjectSpec("old", "Old", True),
        ProjectSpec("earlier", "Earlier", True),
    ]
    adjustments = dataframe_module.ProjectAdjustments(
        {"Earlier": "Old", "Old": "Work"},
        [],
        {
            "archive-b": {"targetId": "archive-b", "targetName": "Archive"},
            "child": {"targetId": "archive-b", "targetName": "Archive"},
        },
    )
    expected = {
        "work": ("work", "Work"),
        "child": ("archive-b", "Archive · archive-b"),
        "leaf": ("archive-b", "Archive · archive-b"),
        "active-archive": ("active-archive", "Archive · active-archive"),
        "archive-a": ("archive-a", "Archive · archive-a"),
        "archive-b": ("archive-b", "Archive · archive-b"),
        "old": ("work", "Work"),
        "earlier": ("work", "Work"),
    }
    report = _load_adjusted_activity(
        monkeypatch, projects, tuple(expected), adjustments
    )
    assert {
        row.parent_project_id: (row.root_project_id, row.root_project_name)
        for row in report.itertuples()
    } == expected

    hierarchy = dataframe_module.resolve_project_hierarchy(
        {spec.id: _project(spec) for spec in projects}, adjustments
    )
    assert hierarchy.parents["archive-b"] is None
    assert hierarchy.parents["leaf"] == "child"
    assert hierarchy.parents["child"] == "archive-b"
    assert hierarchy.parents["earlier"] == "old"
    assert {
        project_id: (group.root_id, group.name)
        for project_id, group in hierarchy.groups.items()
    } == expected


def test_cyclic_and_missing_project_links_leave_saved_rules_intact(tmp_path) -> None:
    projects = {
        spec.id: _project(spec)
        for spec in [
            ProjectSpec("one", "One", True),
            ProjectSpec("two", "Two", True),
            ProjectSpec("work", "Work", False),
            ProjectSpec("first", "First", False, "work"),
            ProjectSpec("second", "Second", False, "work"),
            ProjectSpec("orphan", "Orphan", True, "unknown-parent"),
        ]
    }
    original = dataframe_module.ProjectAdjustments(
        {"One": "Two", "Two": "One"},
        [],
        {
            "first": {"targetId": "second", "targetName": "Second"},
            "second": {"targetId": "first", "targetName": "First"},
            "orphan": {"targetId": "unavailable", "targetName": "Former group"},
        },
    )
    path = tmp_path / "projects.py"
    path.write_text(
        dataframe_module.render_adjustments_file_content(*original), encoding="utf-8"
    )
    adjustments = dataframe_module.load_adjustments_file(path)
    hierarchy = dataframe_module.resolve_project_hierarchy(projects, adjustments)

    for project_id, group in hierarchy.groups.items():
        assert hierarchy.parents[group.root_id] is None, project_id
    assert (
        hierarchy.groups["first"].root_id
        == hierarchy.groups["second"].root_id
        == "work"
    )
    assert hierarchy.groups["orphan"].root_id == "orphan"
    assert adjustments == dataframe_module.load_adjustments_file(path) == original


def test_load_project_adjustments_uses_env_personal_dir_and_safe_literals(
    monkeypatch, tmp_path
) -> None:
    personal_dir = tmp_path / "personal"
    personal_dir.mkdir()
    adjustment_file = personal_dir / "archived_root_projects.py"
    adjustment_file.write_text(
        dataframe_module.render_adjustments_file_content(
            {
                'Archived "Research"': "Academy / North Wing",
                "Line\nBreak": 'Target "Quoted"',
            },
            ['Parent "One"'],
        ),
        encoding="utf-8",
    )
    monkeypatch.setenv("TODOIST_PERSONAL_DIR", str(personal_dir))

    mapping = dataframe_module.load_project_adjustments().mappings

    assert mapping == {
        'Archived "Research"': "Academy / North Wing",
        "Line\nBreak": 'Target "Quoted"',
    }


def test_load_project_adjustments_rejects_non_literal_code(monkeypatch, tmp_path) -> None:
    personal_dir = tmp_path / "personal"
    personal_dir.mkdir()
    evil_file = personal_dir / "evil.py"
    evil_file.write_text(
        "\n".join(
            [
                'link_adjustements = {"Safe": "Target"}',
                'raise RuntimeError("boom")',
            ]
        ),
        encoding="utf-8",
    )
    monkeypatch.setenv("TODOIST_PERSONAL_DIR", str(personal_dir))

    with pytest.raises(ValueError, match="literal assignments"):
        dataframe_module.load_project_adjustments("evil.py")


def test_promoted_archive_and_current_root_share_only_explicit_named_report(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    specs = [
        ProjectSpec("old", "Health", True),
        ProjectSpec("child", "Exercise", True, "old", "old"),
        ProjectSpec("current", "Health", False),
    ]
    report = _load_adjusted_activity(
        monkeypatch,
        specs,
        ("old", "child", "current"),
        dataframe_module.ProjectAdjustments({"Health": "Health"}, ["Health"], {}),
    )
    assert report.groupby("root_project_name").size().to_dict() == {"Health": 3}
    assert report.groupby("root_project_id").size().to_dict() == {
        "old": 2,
        "current": 1,
    }

    separate = _load_adjusted_activity(
        monkeypatch,
        specs,
        ("old", "child", "current"),
        dataframe_module.ProjectAdjustments({}, ["Health"], {}),
    )
    assert separate.groupby("root_project_name").size().to_dict() == {
        "Health · old": 2,
        "Health · current": 1,
    }
