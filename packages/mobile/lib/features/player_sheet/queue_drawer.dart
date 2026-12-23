import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../app/app_providers.dart';
import '../../theme/journal_theme.dart';

class QueueDrawer extends ConsumerWidget {
  const QueueDrawer({super.key});

  static Future<void> open(BuildContext context) {
    return showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      builder: (_) => const FractionallySizedBox(
        heightFactor: 0.68,
        child: QueueDrawer(),
      ),
    );
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final snap = ref.watch(playerSnapshotProvider).asData?.value;
    final handler = ref.read(mobileServicesProvider).audioHandler;
    final queue = snap?.queue ?? const [];
    final currentIndex = snap?.currentIndex ?? -1;
    final cs = Theme.of(context).colorScheme;

    return SafeArea(
      top: false,
      child: Column(
        children: [
          Padding(
            padding: const EdgeInsets.fromLTRB(18, 2, 10, 10),
            child: Row(
              children: [
                Text(
                  '当前队列 (${queue.length})',
                  style: JournalTheme.displaySerif(fontSize: 18.5),
                ),
                const Spacer(),
                if (queue.isNotEmpty)
                  TextButton.icon(
                    onPressed: () {
                      handler.clearQueue();
                      Navigator.of(context).pop();
                    },
                    icon: const Icon(Icons.delete_outline_rounded, size: 18),
                    label: const Text('清空'),
                  ),
              ],
            ),
          ),
          const Divider(),
          Expanded(
            child: queue.isEmpty
                ? Center(
                    child: Text('播放队列为空', style: TextStyle(color: cs.onSurfaceVariant)),
                  )
                // ClipRect + nested Material prevents ListTile ink/background from bleeding
                // onto the BottomSheet's ancestor Material above the scroll viewport.
                : ClipRect(
                    child: Material(
                      type: MaterialType.transparency,
                      child: ReorderableListView.builder(
                        padding: const EdgeInsets.symmetric(horizontal: 10, vertical: 6),
                        itemCount: queue.length,
                        onReorder: handler.reorderQueue,
                        itemBuilder: (context, idx) {
                          final track = queue[idx];
                          final isCurrent = idx == currentIndex;
                          return Padding(
                            key: ValueKey('queue_${track.id}_$idx'),
                            padding: const EdgeInsets.symmetric(vertical: 2),
                            child: Material(
                              color: isCurrent
                                  ? cs.secondaryContainer.withValues(alpha: 0.65)
                                  : Colors.transparent,
                              borderRadius: BorderRadius.circular(14),
                              clipBehavior: Clip.antiAlias,
                              child: ListTile(
                                dense: false,
                                contentPadding: const EdgeInsets.only(left: 12, right: 4),
                                leading: Icon(
                                  isCurrent ? Icons.graphic_eq_rounded : Icons.drag_handle_rounded,
                                  color: isCurrent ? cs.primary : cs.onSurfaceVariant,
                                ),
                                title: Text(
                                  track.name,
                                  maxLines: 1,
                                  overflow: TextOverflow.ellipsis,
                                  style: TextStyle(
                                    fontWeight: isCurrent ? FontWeight.w700 : FontWeight.w500,
                                    color: isCurrent ? cs.primary : cs.onSurface,
                                  ),
                                ),
                                subtitle: Text(
                                  track.singer,
                                  maxLines: 1,
                                  overflow: TextOverflow.ellipsis,
                                  style: TextStyle(fontSize: 12, color: cs.onSurfaceVariant),
                                ),
                                trailing: IconButton(
                                  icon: Icon(
                                    Icons.close_rounded,
                                    size: 18,
                                    color: cs.onSurfaceVariant,
                                  ),
                                  onPressed: () => handler.removeFromQueue(idx),
                                ),
                                onTap: () => handler.skipToQueueItem(idx),
                              ),
                            ),
                          );
                        },
                      ),
                    ),
                  ),
          ),
        ],
      ),
    );
  }
}
