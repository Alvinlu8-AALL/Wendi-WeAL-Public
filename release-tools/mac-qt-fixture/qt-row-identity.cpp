// Qt 5.15.14 control for comparing accessible elements with their backing model rows.
#include <QtCore/QJsonDocument>
#include <QtCore/QJsonObject>
#include <QtGui/QAccessible>
#include <QtGui/QStandardItemModel>
#include <QtWidgets/QApplication>
#include <QtWidgets/QLabel>
#include <QtWidgets/QListView>
#include <cstdio>

int main(int argc, char **argv)
{
    qputenv("QT_QPA_PLATFORM", "offscreen");
    QApplication app(argc, argv);
    if (qstrcmp(qVersion(), "5.15.14") != 0)
        qFatal("This control requires Qt 5.15.14 at runtime");

    const QString firstId = QStringLiteral("740010000000000001");
    const QString secondId = QStringLiteral("740010000000000002");
    const QString body = QStringLiteral("Identical visible message");
    QStandardItemModel model;
    for (const QString &id : {firstId, secondId}) {
        auto *item = new QStandardItem(body);
        item->setData(id, Qt::UserRole);
        model.appendRow(item);
    }

    QListView view;
    view.setObjectName(QStringLiteral("history"));
    view.setModel(&model);
    auto *history = QAccessible::queryAccessibleInterface(&view);
    auto *table = history ? history->tableInterface() : nullptr;
    auto *first = table ? table->cellAt(0, 0) : nullptr;
    auto *second = table ? table->cellAt(1, 0) : nullptr;
    if (!first || !second || !first->isValid() || !second->isValid())
        qFatal("Could not obtain two valid accessible cells");

    QJsonObject checks;
    checks["model_ids_distinct"] = model.index(0, 0).data(Qt::UserRole) == firstId
        && model.index(1, 0).data(Qt::UserRole) == secondId && firstId != secondId;
    checks["both_accessible_names_match_body"] = first->text(QAccessible::Name) == body
        && second->text(QAccessible::Name) == body;
    const auto firstElementId = QAccessible::uniqueId(first);
    const auto secondElementId = QAccessible::uniqueId(second);
    checks["accessible_cells_have_distinct_ids"] = firstElementId && secondElementId
        && firstElementId != secondElementId;
    checks["both_cell_objects_null"] = !first->object() && !second->object();
    checks["both_cells_share_view_parent"] = first->parent() == history
        && second->parent() == history && history->object() == &view;

    QLabel firstBubble(body), secondBubble(body);
    const QString commonName = QStringLiteral("chat_bubble_item_view");
    firstBubble.setObjectName(commonName);
    secondBubble.setObjectName(commonName);
    auto *a = QAccessible::queryAccessibleInterface(&firstBubble);
    auto *b = QAccessible::queryAccessibleInterface(&secondBubble);
    if (!a || !b || a->object() != &firstBubble || b->object() != &secondBubble)
        qFatal("Could not obtain the two labels' backing objects");
    checks["distinct_widgets_can_share_object_name"] = a->object() != b->object()
        && a->object()->objectName() == commonName && b->object()->objectName() == commonName;
    const auto bindRow = [&model](QLabel &bubble, int row) {
        const auto index = model.index(row, 0);
        bubble.setText(index.data(Qt::DisplayRole).toString());
        bubble.setObjectName(index.data(Qt::UserRole).toString());
    };
    bindRow(firstBubble, 0);
    bindRow(secondBubble, 1);
    checks["explicit_row_names_recover_ids"] = a->object()->objectName() == firstId
        && b->object()->objectName() == secondId;
    checks["names_exposed_as_qobject_property"] = a->object()->property("objectName") == firstId
        && b->object()->property("objectName") == secondId;
    checks["widget_accessible_text_remains_body"] = a->text(QAccessible::Name) == body
        && b->text(QAccessible::Name) == body;

    // Reuse one widget for the other synthetic row without recreating its accessible element.
    const auto previousElementId = QAccessible::uniqueId(a);
    bindRow(firstBubble, 1);
    auto *reused = QAccessible::queryAccessibleInterface(&firstBubble);
    checks["reused_widget_keeps_element_id_when_row_changes"] = reused && previousElementId
        && QAccessible::uniqueId(reused) == previousElementId
        && reused->object() && reused->object()->objectName() == secondId;

    // Exercise only the public Qt field read observed in WeChat 270390's announcement branch.
    // Stock Qt 5.15.14 does not itself post an AppKit announcement for this event.
    const auto announcement = static_cast<QAccessible::Event>(0x80d0);
    QAccessibleEvent privateEvent(first, announcement), groupEvent(second, announcement);
    checks["two_cell_events_have_the_same_name"] = privateEvent.accessibleInterface() == first
        && groupEvent.accessibleInterface() == second && privateEvent.uniqueId() != groupEvent.uniqueId()
        && first->text(QAccessible::Name) == body && second->text(QAccessible::Name) == body;

    const QString summary = QStringLiteral("Two unread chats");
    view.setAccessibleName(summary);
    QAccessibleEvent listEvent(&view, announcement);
    checks["object_event_targets_view_itself"] = listEvent.object() == &view && listEvent.child() == -1
        && listEvent.uniqueId() == QAccessible::uniqueId(history)
        && listEvent.uniqueId() != firstElementId && listEvent.uniqueId() != secondElementId;
    checks["list_event_uses_list_name"] = listEvent.accessibleInterface() == history
        && history->text(QAccessible::Name) == summary && summary != body;

    firstBubble.setAccessibleName(body);
    QAccessibleEvent pending(&firstBubble, announcement);
    auto *before = pending.accessibleInterface();
    if (!before)
        qFatal("Could not resolve the event's accessible source");
    const QString nameAtCreation = before->text(QAccessible::Name);
    firstBubble.setAccessibleName(summary);
    auto *after = pending.accessibleInterface();
    checks["event_source_name_can_change_after_creation"] = before == after && nameAtCreation == body
        && after->text(QAccessible::Name) == summary && firstBubble.text() == body;

    const QJsonObject report{{"qt_runtime", qVersion()}, {"platform", app.platformName()},
                             {"checks", checks}};
    std::fputs(QJsonDocument(report).toJson().constData(), stdout);
    for (const QJsonValue &result : checks) {
        if (!result.toBool())
            return 1;
    }
    return 0;
}
