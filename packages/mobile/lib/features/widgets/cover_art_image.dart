import 'dart:async';
import 'dart:io';

import 'package:cached_network_image/cached_network_image.dart';
import 'package:flutter/material.dart';

import '../../core/utils/cover_url_utils.dart';
import '../../theme/app_skin.dart';

/// Unified cover image widget that attaches browser User-Agent & CDN Referer
/// headers, automatically cycles through fallback URLs & degraded CDN variants
/// on failure, and retries once after a short backoff for transient blips.
class CoverArtImage extends StatefulWidget {
  const CoverArtImage({
    super.key,
    required this.url,
    this.fallbackUrls = const <String?>[],
    this.localFilePath,
    this.width,
    this.height,
    this.borderRadius = 8,
    this.isCircle = false,
    this.iconSize = 24,
    this.thumbnailSize = 400,
  });

  final String? url;
  final List<String?> fallbackUrls;
  final String? localFilePath;
  final double? width;
  final double? height;
  final double borderRadius;
  final bool isCircle;
  final double iconSize;
  final int thumbnailSize;

  static const String browserUserAgent = CoverUrlUtils.browserUserAgent;

  static String? normalizeUrl(String? raw, {int thumbnailSize = 400}) =>
      CoverUrlUtils.normalizeUrl(raw, thumbnailSize: thumbnailSize);

  static Map<String, String> headersForUrl(String url) =>
      CoverUrlUtils.headersForUrl(url);

  static File? _existingLocalFile(String? rawPath) {
    final trimmed = rawPath?.trim();
    if (trimmed == null || trimmed.isEmpty) return null;
    try {
      final file = File(trimmed);
      if (file.existsSync() && file.lengthSync() > 0) {
        return file;
      }
    } catch (_) {}
    return null;
  }

  @override
  State<CoverArtImage> createState() => _CoverArtImageState();
}

class _CoverArtImageState extends State<CoverArtImage> {
  static const Duration _transientRetryDelay = Duration(milliseconds: 700);

  late List<String> _candidates;
  late String _signature;
  int _candidateIndex = 0;
  int _retryRound = 0;
  bool _waitingRetry = false;
  bool _exhausted = false;
  bool _handlingError = false;
  Timer? _retryTimer;

  @override
  void initState() {
    super.initState();
    _rebuildCandidates();
  }

  @override
  void didUpdateWidget(covariant CoverArtImage oldWidget) {
    super.didUpdateWidget(oldWidget);
    final nextCandidates = CoverUrlUtils.collectCandidateUrls(
      widget.url,
      widget.fallbackUrls,
      thumbnailSize: widget.thumbnailSize,
    );
    final nextSig = nextCandidates.join('\n');
    if (nextSig != _signature) {
      _retryTimer?.cancel();
      _retryTimer = null;
      _candidates = nextCandidates;
      _signature = nextSig;
      _candidateIndex = 0;
      _retryRound = 0;
      _waitingRetry = false;
      _exhausted = false;
      _handlingError = false;
    }
  }

  void _rebuildCandidates() {
    _candidates = CoverUrlUtils.collectCandidateUrls(
      widget.url,
      widget.fallbackUrls,
      thumbnailSize: widget.thumbnailSize,
    );
    _signature = _candidates.join('\n');
    _candidateIndex = 0;
    _retryRound = 0;
    _waitingRetry = false;
    _exhausted = false;
    _handlingError = false;
  }

  @override
  void dispose() {
    _retryTimer?.cancel();
    super.dispose();
  }

  void _advanceAfterError(String failedUrl, int failedRound) {
    if (!mounted || _handlingError) return;
    if (_candidateIndex >= _candidates.length) return;
    if (_candidates[_candidateIndex] != failedUrl || _retryRound != failedRound) {
      return;
    }
    _handlingError = true;

    WidgetsBinding.instance.addPostFrameCallback((_) {
      _handlingError = false;
      if (!mounted) return;
      if (_candidateIndex >= _candidates.length ||
          _candidates[_candidateIndex] != failedUrl ||
          _retryRound != failedRound) {
        return;
      }

      // 1. Immediately try the next fallback source or CDN variant
      if (_candidateIndex + 1 < _candidates.length) {
        setState(() {
          _candidateIndex += 1;
        });
        return;
      }

      // 2. After exhausting all candidates once, schedule one delayed transient retry on primary URL
      if (_retryRound == 0 && _candidates.isNotEmpty) {
        _retryTimer?.cancel();
        setState(() {
          _waitingRetry = true;
        });
        _retryTimer = Timer(_transientRetryDelay, () {
          if (!mounted) return;
          setState(() {
            _retryRound = 1;
            _candidateIndex = 0;
            _waitingRetry = false;
          });
        });
        return;
      }

      setState(() {
        _exhausted = true;
      });
    });
  }

  @override
  Widget build(BuildContext context) {
    final tokens = context.skinTokens;
    final placeholder = Container(
      width: widget.width,
      height: widget.height,
      color: tokens.washSoft,
      alignment: Alignment.center,
      child: Icon(
        Icons.album_outlined,
        size: widget.iconSize,
        color: tokens.subtle,
      ),
    );

    final String? activeUrl =
        (!_exhausted && !_waitingRetry && _candidateIndex < _candidates.length)
            ? _candidates[_candidateIndex]
            : null;
    final int currentRound = _retryRound;

    final dpr = MediaQuery.devicePixelRatioOf(context).clamp(1.0, 3.0);
    final cacheW = widget.width != null && widget.width!.isFinite
        ? (widget.width! * dpr).round().clamp(64, 1200)
        : null;
    final cacheH = widget.height != null && widget.height!.isFinite
        ? (widget.height! * dpr).round().clamp(64, 1200)
        : null;

    final Widget networkOrPlaceholder = activeUrl == null
        ? placeholder
        : CachedNetworkImage(
            key: ValueKey<String>('$activeUrl#$currentRound'),
            imageUrl: activeUrl,
            cacheKey: currentRound == 0 ? activeUrl : '$activeUrl#r$currentRound',
            httpHeaders: CoverUrlUtils.headersForUrl(activeUrl),
            width: widget.width,
            height: widget.height,
            memCacheWidth: cacheW,
            memCacheHeight: cacheH,
            fit: BoxFit.cover,
            fadeInDuration: const Duration(milliseconds: 180),
            placeholder: (_, _) => placeholder,
            errorWidget: (_, _, _) {
              _advanceAfterError(activeUrl, currentRound);
              return placeholder;
            },
          );

    final localFile = CoverArtImage._existingLocalFile(widget.localFilePath);
    final Widget content = localFile != null
        ? Image.file(
            localFile,
            width: widget.width,
            height: widget.height,
            fit: BoxFit.cover,
            errorBuilder: (_, _, _) => networkOrPlaceholder,
          )
        : networkOrPlaceholder;

    if (widget.isCircle) {
      return ClipOval(child: content);
    }
    return ClipRRect(
      borderRadius: BorderRadius.circular(widget.borderRadius),
      child: content,
    );
  }
}
