package com.todoistassistant;

import java.time.Clock;
import java.time.DayOfWeek;
import java.time.LocalDate;
import java.time.ZonedDateTime;
import java.util.Random;
import org.json.JSONArray;
import org.json.JSONObject;

/** An offline example; never enters the user's saved snapshot. */
final class DemoData {
  private static JSONObject event(
      String id, String project, String title, String type, ZonedDateTime time) throws Exception {
    return new JSONObject()
        .put("id", type + "-" + id)
        .put("object_id", id)
        .put("object_type", "item")
        .put("event_type", type)
        .put("parent_project_id", project)
        .put("event_date", time.toInstant().toString())
        .put("extra_data", new JSONObject().put("content", title));
  }

  static JSONObject create(Clock clock) throws Exception {
    LocalDate today = LocalDate.now(clock), monday = today.with(DayOfWeek.MONDAY);
    String[] ids = {"work", "product", "life", "studio", "learning"};
    String[] names = {"Fieldwork", "Atlas launch", "Outdoors", "Studio", "Learning"};
    String[] colors = {"blue", "blue", "green", "violet", "orange"};
    String[][] titles = {
      {"Review interview notes", "Map the next survey route", "Check trail coordinates"},
      {"Proofread the field guide", "Test the offline map", "Review the launch checklist"},
      {"Plan a weekend hike", "Service the bike", "Pack the climbing gear"},
      {"Edit the photo essay", "Print contact sheets", "Record the voiceover"},
      {"Practice Spanish", "Review flashcards", "Read a chapter"}
    };
    JSONArray projects = new JSONArray(), tasks = new JSONArray(), events = new JSONArray();
    for (int i = 0; i < ids.length; i++) {
      projects.put(
          new JSONObject()
              .put("id", ids[i])
              .put("name", names[i])
              .put("color", colors[i])
              .put("parent_id", i == 1 ? "work" : null)
              .put("created_at", today.minusDays(180 - 18L * i).toString()));
    }
    Random random = new Random(73);
    for (int i = 1; i <= 40; i++) {
      int project = i % ids.length;
      tasks.put(
          new JSONObject()
              .put("id", "task-" + i)
              .put("project_id", ids[project])
              .put("content", titles[project][i % 3] + " · " + (i / 15 + 1))
              .put("priority", 1 + random.nextInt(4))
              .put(
                  "due",
                  new JSONObject().put("date", today.plusDays(random.nextInt(16) - 2).toString()))
              .put("labels", new JSONArray().put(i == 1 ? "fire" : "next")));
    }
    // A launch sprint, a quieter week and a gradual return to regular work.
    int[] pace = {6, 8, 7, 11, 14, 4, 6, 9, 10};
    LocalDate start = monday.minusWeeks(8);
    for (int day = 0; !start.plusDays(day).isAfter(today); day++) {
      LocalDate date = start.plusDays(day);
      boolean weekend = day % 7 >= 5;
      int count = (weekend ? 2 : pace[day / 7]) + random.nextInt(5);
      for (int j = 0; j < count; j++) {
        int project = weekend && j % 2 == 0 ? 2 : random.nextInt(ids.length);
        if (day / 7 == 4 && j % 2 == 0) project = 1;
        String id = "sample-" + day + "-" + j;
        String title = titles[project][random.nextInt(3)];
        ZonedDateTime done =
            date.atTime(7 + random.nextInt(14), random.nextInt(60)).atZone(clock.getZone());
        // Keep the new week's pace chart populated even early on Monday.
        if (date.equals(monday) && j == 0) done = date.atStartOfDay(clock.getZone());
        int hours = random.nextInt(144);
        boolean edited = random.nextBoolean();
        if (done.toInstant().isAfter(clock.instant())) continue;
        ZonedDateTime added = done.minusHours(2 + hours * hours / 144);
        events.put(event(id, ids[project], title, "added", added));
        if (edited) {
          JSONObject update = event(id, ids[project], title, "updated", added.plusHours(1));
          if (j % 3 == 0)
            update
                .getJSONObject("extra_data")
                .put("last_due_date", added.toLocalDate().toString())
                .put("due_date", date.plusDays(1).toString());
          events.put(update);
        }
        events.put(event(id, ids[project], title, "completed", done));
        if (day == 3 && j == 0)
          events.put(event(id, ids[project], title, "uncompleted", done.plusMinutes(15)));
      }
    }
    return new JSONObject()
        .put("schemaVersion", 2)
        .put("userId", "demo")
        .put("projects", projects)
        .put("tasks", tasks)
        .put("activities", events)
        .put("syncedAt", clock.instant().toString())
        .put("historyComplete", true)
        .put(
            "historyStart",
            monday.minusWeeks(9).atStartOfDay(clock.getZone()).toInstant().toString());
  }
}
