import 'package:flutter/material.dart';

import '../../theme/app_skin.dart';
import '../../theme/journal_theme.dart';

/// Builds inline [InlineSpan]s supporting `**bold**` and `` `inline code` ``.
/// Unclosed delimiters degrade safely to plain text without throwing.
List<InlineSpan> buildInlineMarkdownSpans(
  String text, {
  required TextStyle baseStyle,
  required AppSkinTokens tokens,
}) {
  if (text.isEmpty) return const [];

  final spans = <InlineSpan>[];
  final buffer = StringBuffer();
  var i = 0;

  void flushPlain() {
    if (buffer.isNotEmpty) {
      spans.add(TextSpan(text: buffer.toString(), style: baseStyle));
      buffer.clear();
    }
  }

  while (i < text.length) {
    // Handle **bold**
    if (i + 1 < text.length && text[i] == '*' && text[i + 1] == '*') {
      final closeIdx = text.indexOf('**', i + 2);
      if (closeIdx > i + 2) {
        flushPlain();
        final boldContent = text.substring(i + 2, closeIdx);
        spans.add(
          TextSpan(
            text: boldContent,
            style: baseStyle.copyWith(
              fontWeight: FontWeight.w600,
              color: tokens.ink,
            ),
          ),
        );
        i = closeIdx + 2;
        continue;
      }
    }

    // Handle `code`
    if (text[i] == '`') {
      final closeIdx = text.indexOf('`', i + 1);
      if (closeIdx > i + 1) {
        flushPlain();
        final codeContent = text.substring(i + 1, closeIdx);
        spans.add(
          TextSpan(
            text: ' $codeContent ',
            style: JournalTheme.monoMeta(
              fontSize: (baseStyle.fontSize ?? 13) - 1,
              color: tokens.accent,
              fontWeight: FontWeight.w500,
            ).copyWith(
              backgroundColor: tokens.accent.withValues(alpha: 0.10),
            ),
          ),
        );
        i = closeIdx + 1;
        continue;
      }
    }

    buffer.write(text[i]);
    i += 1;
  }

  flushPlain();
  return spans;
}

/// Zero-dependency lightweight Markdown renderer tailored for concise mobile
/// release notes across all Koda skins.
class ReleaseNotesMarkdown extends StatelessWidget {
  const ReleaseNotesMarkdown({
    super.key,
    required this.markdown,
    this.compact = false,
  });

  final String markdown;
  final bool compact;

  static final RegExp _headingRe = RegExp(r'^(#{1,3})\s+(.+)$');
  static final RegExp _unorderedRe = RegExp(r'^\s*[-*•]\s+(.+)$');
  static final RegExp _orderedRe = RegExp(r'^\s*(\d+)\.\s+(.+)$');
  static final RegExp _dividerRe = RegExp(r'^\s*(?:---+|\*\*\*+)\s*$');

  @override
  Widget build(BuildContext context) {
    final tokens = context.skinTokens;
    final normalized =
        markdown.replaceAll('\r\n', '\n').replaceAll('\r', '\n').trim();
    if (normalized.isEmpty) return const SizedBox.shrink();

    final baseFontSize = compact ? 12.5 : 13.5;
    final baseStyle = TextStyle(
      fontSize: baseFontSize,
      height: 1.5,
      color: tokens.ink,
    );

    final lines = normalized.split('\n');
    final children = <Widget>[];
    final paragraphLines = <String>[];

    void flushParagraph() {
      if (paragraphLines.isEmpty) return;
      final text = paragraphLines.join(' ').trim();
      paragraphLines.clear();
      if (text.isEmpty) return;
      children.add(
        Padding(
          padding: EdgeInsets.only(bottom: compact ? 6 : 8),
          child: Text.rich(
            TextSpan(
              children: buildInlineMarkdownSpans(
                text,
                baseStyle: baseStyle,
                tokens: tokens,
              ),
            ),
          ),
        ),
      );
    }

    for (final rawLine in lines) {
      final line = rawLine.trimRight();
      if (line.trim().isEmpty) {
        flushParagraph();
        continue;
      }

      if (_dividerRe.hasMatch(line)) {
        flushParagraph();
        children.add(
          Padding(
            padding: EdgeInsets.symmetric(vertical: compact ? 4 : 6),
            child: Divider(height: 1, color: tokens.line),
          ),
        );
        continue;
      }

      final headingMatch = _headingRe.firstMatch(line);
      if (headingMatch != null) {
        flushParagraph();
        final level = headingMatch.group(1)!.length;
        final headingText = headingMatch.group(2)!.trim();
        final fontSize = level == 1
            ? (compact ? 15.0 : 16.5)
            : (level == 2 ? (compact ? 14.0 : 15.0) : (compact ? 13.0 : 14.0));
        children.add(
          Padding(
            padding: EdgeInsets.only(
              top: children.isEmpty ? 0 : (compact ? 6 : 8),
              bottom: compact ? 4 : 6,
            ),
            child: Text(
              headingText,
              style: level <= 2
                  ? JournalTheme.displaySerif(
                      fontSize: fontSize,
                      color: tokens.ink,
                    )
                  : TextStyle(
                      fontSize: fontSize,
                      fontWeight: FontWeight.w600,
                      color: tokens.ink,
                    ),
            ),
          ),
        );
        continue;
      }

      final bulletMatch = _unorderedRe.firstMatch(line);
      if (bulletMatch != null) {
        flushParagraph();
        final itemText = bulletMatch.group(1)!.trim();
        children.add(
          Padding(
            padding: EdgeInsets.only(bottom: compact ? 5 : 6),
            child: Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Padding(
                  padding: const EdgeInsets.only(top: 7, right: 8),
                  child: Container(
                    width: 5,
                    height: 5,
                    decoration: BoxDecoration(
                      color: tokens.accent,
                      shape: BoxShape.circle,
                    ),
                  ),
                ),
                Expanded(
                  child: Text.rich(
                    TextSpan(
                      children: buildInlineMarkdownSpans(
                        itemText,
                        baseStyle: baseStyle.copyWith(color: tokens.muted),
                        tokens: tokens,
                      ),
                    ),
                  ),
                ),
              ],
            ),
          ),
        );
        continue;
      }

      final orderedMatch = _orderedRe.firstMatch(line);
      if (orderedMatch != null) {
        flushParagraph();
        final indexLabel = orderedMatch.group(1)!;
        final itemText = orderedMatch.group(2)!.trim();
        children.add(
          Padding(
            padding: EdgeInsets.only(bottom: compact ? 5 : 6),
            child: Row(
              crossAxisAlignment: CrossAxisAlignment.start,
              children: [
                Padding(
                  padding: const EdgeInsets.only(top: 1, right: 7),
                  child: Text(
                    '$indexLabel.',
                    style: JournalTheme.monoMeta(
                      fontSize: baseFontSize - 1,
                      fontWeight: FontWeight.w600,
                      color: tokens.accent,
                    ),
                  ),
                ),
                Expanded(
                  child: Text.rich(
                    TextSpan(
                      children: buildInlineMarkdownSpans(
                        itemText,
                        baseStyle: baseStyle.copyWith(color: tokens.muted),
                        tokens: tokens,
                      ),
                    ),
                  ),
                ),
              ],
            ),
          ),
        );
        continue;
      }

      paragraphLines.add(line.trim());
    }

    flushParagraph();

    return Column(
      crossAxisAlignment: CrossAxisAlignment.start,
      mainAxisSize: MainAxisSize.min,
      children: children,
    );
  }
}
