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
      backgroundColor: JournalColors.surface,
      shape: const RoundedRectangleBorder(
        borderRadius: BorderRadius.vertical(top: Radius.circular(16)),
      ),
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

    return SafeArea(
      child: Column(
        children: [
          Padding(
            padding: const EdgeInsets.fromLTRB(16, 14, 8, 8),
            child: Row(
              children: [
                Text(
                  '当前队列 (${queue.length})',
                  style: JournalTheme.displaySerif(fontSize: 18),
                ),
                const Spacer(),
                if (queue.isNotEmpty)
                  TextButton.icon(
                    onPressed: () {
                      handler.clearQueue();
                      Navigator.of(context).pop();
                    },
                    icon: const Icon(Icons.delete_outline, size: 18),
                    label: const Text('清空'),
                  ),
              ],
            ),
          ),
          const Divider(),
          Expanded(
            child: queue.isEmpty
                ? const Center(
                    child: Text('播放队列为空', style: TextStyle(color: JournalColors.muted)),
                  )
                : ReorderableListView.builder(
                    itemCount: queue.length,
                    onReorder: handler.reorderQueue,
                    itemBuilder: (context, idx) {
                      final track = queue[idx];
                      final isCurrent = idx == currentIndex;
                      return ListTile(
                        key: ValueKey('queue_${track.id}_$idx'),
                        selected: isCurrent,
                        selectedTileColor: JournalColors.washSoft,
                        leading: Icon(
                          isCurrent ? Icons.graphic_eq_rounded : Icons.drag_handle_rounded,
                          color: isCurrent ? JournalColors.accent : JournalColors.subtle,
                        ),
                        title: Text(
                          track.name,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: TextStyle(
                            fontWeight: isCurrent ? FontWeight.w700 : FontWeight.w500,
                            color: isCurrent ? JournalColors.accent : JournalColors.ink,
                          ),
                        ),
                        subtitle: Text(
                          track.singer,
                          maxLines: 1,
                          overflow: TextOverflow.ellipsis,
                          style: const TextStyle(fontSize: 12, color: JournalColors.muted),
                        ),
                        trailing: IconButton(
                          icon: const Icon(Icons.close, size: 18, color: JournalColors.subtle),
                          onPressed: () => handler.removeFromQueue(idx),
                        ),
                        onTap: () => handler.playTracks(queue, startIndex: idx),
                      );
                    },
                  ),
          ),
        ],
      ),
    );
  }
}
