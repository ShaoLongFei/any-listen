import 'dart:async';

import 'package:flutter/material.dart';
import 'package:flutter_riverpod/flutter_riverpod.dart';

import '../../app/app_providers.dart';
import '../../core/models/music_models.dart';
import '../../theme/app_skin.dart';
import '../../theme/journal_theme.dart';
import '../downloads/download_quality_sheet.dart';
import 'cover_art_image.dart';

/// Bottom sheet allowing the user to add a [MusicTrack] to any playlist
/// (favorites, default, or custom user playlists) or create a new playlist on the spot.
class AddToPlaylistSheet extends ConsumerWidget {
  const AddToPlaylistSheet({super.key, required this.track});

  final MusicTrack track;

  static Future<void> open(BuildContext context, MusicTrack track) {
    return showModalBottomSheet<void>(
      context: context,
      isScrollControlled: true,
      builder: (_) => FractionallySizedBox(
        heightFactor: 0.62,
        child: AddToPlaylistSheet(track: track),
      ),
    );
  }

  @override
  Widget build(BuildContext context, WidgetRef ref) {
    final services = ref.read(mobileServicesProvider);
    final trackKey = track.trackKey;
    final downloaded = ref.watch(downloadedTrackSummaryProvider(trackKey));
    final playlists = ref
        .watch(playlistsProvider)
        .where((p) => p.id != 'last_played')
        .toList();
    final tokens = context.skinTokens;

    return SafeArea(
      top: false,
      child: Column(
        children: [
          Padding(
            padding: const EdgeInsets.fromLTRB(16, 14, 12, 10),
            child: Row(
              children: [
                CoverArtImage(
                  url: track.picUrl,
                  localFilePath:
                      localDownloadCoverPathForSummary(services, downloaded),
                  width: 40,
                  height: 40,
                  borderRadius: 6,
                  iconSize: 18,
                  thumbnailSize: 160,
                ),
                const SizedBox(width: 10),
                Expanded(
                  child: Column(
                    crossAxisAlignment: CrossAxisAlignment.start,
                    children: [
                      Text(
                        '添加到歌单',
                        style: TextStyle(
                          fontSize: 15.5,
                          fontWeight: FontWeight.w700,
                          color: tokens.ink,
                        ),
                      ),
                      Text(
                        '${track.name} · ${track.singer}',
                        maxLines: 1,
                        overflow: TextOverflow.ellipsis,
                        style: TextStyle(fontSize: 12, color: tokens.muted),
                      ),
                    ],
                  ),
                ),
                TextButton.icon(
                  onPressed: () => _createAndAdd(context, ref),
                  icon: const Icon(Icons.add_rounded, size: 18),
                  label: const Text('新建歌单'),
                ),
              ],
            ),
          ),
          const Divider(),
          Expanded(
            child: ClipRect(
              child: Material(
                type: MaterialType.transparency,
                child: ListView.builder(
                  itemCount: playlists.length,
                  itemBuilder: (ctx, idx) {
                    final pl = playlists[idx];
                    final alreadyIn = ref.watch(
                      playlistTrackKeysProvider(pl.id)
                          .select((keys) => keys.contains(trackKey)),
                    );
                    final displayName = pl.id == 'love' ? '我喜欢的音乐' : pl.name;
                    return ListTile(
                      leading: Container(
                        width: 40,
                        height: 40,
                        decoration: BoxDecoration(
                          color: pl.id == 'love' ? tokens.wash : tokens.washSoft,
                          borderRadius: BorderRadius.circular(10),
                        ),
                        child: Icon(
                          pl.id == 'love'
                              ? Icons.favorite_rounded
                              : pl.id == 'default'
                                  ? Icons.library_music_rounded
                                  : Icons.queue_music_rounded,
                          size: 20,
                          color: pl.id == 'love' ? tokens.accent : tokens.muted,
                        ),
                      ),
                      title: Text(
                        displayName,
                        style: const TextStyle(fontWeight: FontWeight.w600, fontSize: 14.5),
                      ),
                      subtitle: Text(
                        '${pl.trackCount} 首曲目',
                        style: JournalTheme.monoMeta(fontSize: 11.5, color: tokens.muted),
                      ),
                      trailing: Icon(
                        alreadyIn ? Icons.check_circle_rounded : Icons.add_circle_outline_rounded,
                        color: alreadyIn ? tokens.accent : tokens.subtle,
                      ),
                      onTap: () {
                        if (alreadyIn) {
                          services.db.removeTrackFromPlaylist(pl.id, track.id);
                          unawaited(
                            services.downloadService
                                .onUserPlaylistTracksRemoved(pl.id, [track]),
                          );
                          ref.read(libraryRevisionProvider.notifier).bump();
                          ScaffoldMessenger.of(context).showSnackBar(
                            SnackBar(content: Text('已从「$displayName」移出')),
                          );
                        } else {
                          services.db.addTrackToPlaylist(pl.id, track);
                          unawaited(
                            services.downloadService
                                .onUserPlaylistTracksAdded(pl.id, [track]),
                          );
                          ref.read(libraryRevisionProvider.notifier).bump();
                          Navigator.of(context).pop();
                          ScaffoldMessenger.of(context).showSnackBar(
                            SnackBar(content: Text('已添加到「$displayName」')),
                          );
                        }
                      },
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

  void _createAndAdd(BuildContext context, WidgetRef ref) {
    showDialog<void>(
      context: context,
      builder: (_) => _CreatePlaylistAndAddDialog(
        onSubmit: (name) {
          final db = ref.read(mobileServicesProvider).db;
          final created = db.createPlaylist(name);
          db.addTrackToPlaylist(created.id, track);
          ref.read(libraryRevisionProvider.notifier).bump();
          Navigator.pop(context);
          ScaffoldMessenger.of(context).showSnackBar(
            SnackBar(content: Text('已创建「$name」并添加歌曲')),
          );
        },
      ),
    );
  }
}

class _CreatePlaylistAndAddDialog extends StatefulWidget {
  final ValueChanged<String> onSubmit;
  const _CreatePlaylistAndAddDialog({required this.onSubmit});

  @override
  State<_CreatePlaylistAndAddDialog> createState() =>
      _CreatePlaylistAndAddDialogState();
}

class _CreatePlaylistAndAddDialogState
    extends State<_CreatePlaylistAndAddDialog> {
  final _controller = TextEditingController();

  @override
  void dispose() {
    _controller.dispose();
    super.dispose();
  }

  @override
  Widget build(BuildContext context) {
    return AlertDialog(
      title: const Text('新建歌单并加入'),
      content: TextField(
        controller: _controller,
        autofocus: true,
        decoration: const InputDecoration(hintText: '输入新歌单名称'),
      ),
      actions: [
        TextButton(
          onPressed: () => Navigator.pop(context),
          child: const Text('取消'),
        ),
        FilledButton(
          onPressed: () {
            final name = _controller.text.trim();
            if (name.isNotEmpty) {
              Navigator.pop(context);
              widget.onSubmit(name);
            }
          },
          child: const Text('创建并添加'),
        ),
      ],
    );
  }
}
