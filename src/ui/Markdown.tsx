import * as Clipboard from 'expo-clipboard';
import { Check, Copy } from 'lucide-react-native';
import { Lexer, Token, Tokens } from 'marked';
import React, { memo, useEffect, useMemo, useState } from 'react';
import { Linking, Pressable, ScrollView, StyleSheet, Text, TextStyle, View } from 'react-native';

import { themedStyles, useTheme } from '../design/theme';
import { fonts, radius, spacing } from '../design/tokens';

/** Only these leave the app. An answer is written by a model, which may have
 * read something from a stranger. */
function openLink(url: string): void {
  if (/^(https?:|mailto:)/i.test(url)) void Linking.openURL(url).catch(() => undefined);
}

function plain(text: string): string {
  return text
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&#39;/g, "'")
    .replace(/&amp;/g, '&');
}

function Inline({ tokens, style }: { tokens: Token[]; style?: TextStyle | undefined }) {
  const styles = useStyles();
  return tokens.map((token, index) => {
    switch (token.type) {
      case 'strong':
        return <Text key={index} style={[style, styles.strong]}><Inline style={{ ...style, ...styles.strong }} tokens={token.tokens ?? []} /></Text>;
      case 'em':
        return <Text key={index} style={[style, styles.em]}><Inline style={{ ...style, ...styles.em }} tokens={token.tokens ?? []} /></Text>;
      case 'del':
        return <Text key={index} style={[style, styles.del]}><Inline style={style} tokens={token.tokens ?? []} /></Text>;
      case 'codespan':
        return <Text key={index} style={styles.codespan}>{plain((token as Tokens.Codespan).text)}</Text>;
      case 'br':
        return '\n';
      case 'link': {
        const { href, tokens: inner } = token as Tokens.Link;
        return <Text accessibilityRole="link" key={index} onPress={() => openLink(href)} style={[style, styles.link]}><Inline style={style} tokens={inner} /></Text>;
      }
      case 'image': {
        // Loading it would tell its server that this answer was read.
        const { href, text } = token as Tokens.Image;
        return <Text accessibilityRole="link" key={index} onPress={() => openLink(href)} style={[style, styles.link]}>{text || href}</Text>;
      }
      default:
        return 'tokens' in token && token.tokens
          ? <Inline key={index} style={style} tokens={token.tokens} />
          : plain('text' in token && typeof token.text === 'string' ? token.text : token.raw);
    }
  });
}

/** Copies, and says so for a moment. */
export function CopyButton({ text, label = 'Copy', size = 17 }: { text: string; label?: string; size?: number }) {
  const styles = useStyles();
  const { colors } = useTheme();
  const [copied, setCopied] = useState(false);
  useEffect(() => {
    if (!copied) return;
    const timer = setTimeout(() => setCopied(false), 1_500);
    return () => clearTimeout(timer);
  }, [copied]);
  const Icon = copied ? Check : Copy;
  return (
    <Pressable
      accessibilityLabel={copied ? 'Copied' : label}
      accessibilityRole="button"
      hitSlop={8}
      onPress={() => void Clipboard.setStringAsync(text).then(() => setCopied(true)).catch(() => undefined)}
      style={({ pressed }) => [styles.copy, pressed && styles.pressed]}
    >
      <Icon color={copied ? colors.good : colors.muted} size={size} strokeWidth={1.9} />
    </Pressable>
  );
}

function CodeBlock({ token }: { token: Tokens.Code }) {
  const styles = useStyles();
  return (
    <View style={styles.codeBlock}>
      <View style={styles.codeHead}>
        <Text style={styles.codeLanguage}>{token.lang?.split(/\s/)[0] || 'Text'}</Text>
        <CopyButton label="Copy code" size={16} text={token.text} />
      </View>
      <ScrollView contentContainerStyle={styles.codeBody} horizontal>
        <Text selectable style={styles.code}>{token.text}</Text>
      </ScrollView>
    </View>
  );
}

function List({ token }: { token: Tokens.List }) {
  const styles = useStyles();
  const first = typeof token.start === 'number' ? token.start : 1;
  return (
    <View style={styles.list}>
      {token.items.map((item, index) => (
        <View key={index} style={styles.item}>
          <Text style={[styles.text, styles.itemMark]}>
            {item.task ? (item.checked ? '☑' : '☐') : token.ordered ? `${first + index}.` : '•'}
          </Text>
          <View style={styles.itemBody}><Blocks tokens={item.tokens} /></View>
        </View>
      ))}
    </View>
  );
}

function Table({ token }: { token: Tokens.Table }) {
  const styles = useStyles();
  // Every cell of a column has the same width, so that the lines meet.
  const widths = token.header.map((cell, column) =>
    Math.min(240, Math.max(72, 24 + 8.4 * Math.max(cell.text.length, ...token.rows.map((row) => row[column]?.text.length ?? 0)))),
  );
  return (
    <ScrollView horizontal style={styles.table}>
      <View>
        {[token.header, ...token.rows].map((row, index) => (
          <View key={index} style={[styles.tableRow, index > 0 && styles.tableLine]}>
            {row.map((cell, column) => (
              <Text key={column} style={[styles.text, styles.cell, index === 0 && styles.strong, { width: widths[column] }]}>
                <Inline tokens={cell.tokens} />
              </Text>
            ))}
          </View>
        ))}
      </View>
    </ScrollView>
  );
}

function Blocks({ tokens }: { tokens: Token[] }) {
  const styles = useStyles();
  return tokens.map((token, index) => {
    switch (token.type) {
      case 'space':
      case 'def':
      case 'checkbox':
        return null;
      case 'heading': {
        const { depth, tokens: inner } = token as Tokens.Heading;
        return (
          <Text accessibilityRole="header" key={index} selectable style={[styles.text, depth === 1 ? styles.heading1 : depth === 2 ? styles.heading2 : styles.heading3]}>
            <Inline tokens={inner} />
          </Text>
        );
      }
      case 'code':
        return <CodeBlock key={index} token={token as Tokens.Code} />;
      case 'list':
        return <List key={index} token={token as Tokens.List} />;
      case 'table':
        return <Table key={index} token={token as Tokens.Table} />;
      case 'blockquote':
        return <View key={index} style={styles.quote}><Blocks tokens={(token as Tokens.Blockquote).tokens} /></View>;
      case 'hr':
        return <View key={index} style={styles.rule} />;
      default:
        return (
          <Text key={index} selectable style={styles.text}>
            {'tokens' in token && token.tokens ? <Inline tokens={token.tokens} /> : plain(token.raw.trimEnd())}
          </Text>
        );
    }
  });
}

/** An answer as the model meant it. */
export const Markdown = memo(function Markdown({ text }: { text: string }) {
  const styles = useStyles();
  const tokens = useMemo(() => new Lexer({ gfm: true, breaks: true }).lex(text), [text]);
  return <View style={styles.blocks}><Blocks tokens={tokens} /></View>;
});

const useStyles = themedStyles((colors) => ({
  blocks: { gap: spacing.md },
  text: { color: colors.ink, fontFamily: fonts.regular, fontSize: 16.5, lineHeight: 25 },
  strong: { fontFamily: fonts.bold },
  em: { fontFamily: fonts.italic },
  del: { textDecorationLine: 'line-through' },
  link: { textDecorationLine: 'underline', textDecorationColor: colors.coral },
  codespan: { fontFamily: fonts.mono, fontSize: 15, color: colors.ink, backgroundColor: colors.surface },
  heading1: { fontFamily: fonts.bold, fontSize: 22, lineHeight: 29 },
  heading2: { fontFamily: fonts.bold, fontSize: 19, lineHeight: 26 },
  heading3: { fontFamily: fonts.bold, fontSize: 17, lineHeight: 24 },
  list: { gap: spacing.sm },
  item: { flexDirection: 'row' },
  itemMark: { minWidth: 24, paddingRight: spacing.sm, color: colors.muted, fontVariant: ['tabular-nums'] },
  itemBody: { flex: 1, gap: spacing.sm },
  quote: { borderLeftWidth: 3, borderLeftColor: colors.lineStrong, paddingLeft: spacing.md, gap: spacing.sm },
  rule: { height: StyleSheet.hairlineWidth, backgroundColor: colors.lineStrong, marginVertical: spacing.xs },
  codeBlock: { borderRadius: radius.md, backgroundColor: colors.surface, overflow: 'hidden' },
  codeHead: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', paddingLeft: spacing.md, paddingRight: spacing.xs },
  codeLanguage: { color: colors.muted, fontFamily: fonts.regular, fontSize: 13 },
  codeBody: { paddingHorizontal: spacing.md, paddingBottom: spacing.md },
  code: { color: colors.ink, fontFamily: fonts.mono, fontSize: 14, lineHeight: 21 },
  copy: { width: 40, height: 40, alignItems: 'center', justifyContent: 'center' },
  pressed: { opacity: 0.5 },
  table: { flexGrow: 0 },
  tableRow: { flexDirection: 'row' },
  tableLine: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.lineStrong },
  cell: { paddingRight: spacing.md, paddingVertical: spacing.sm, fontSize: 15, lineHeight: 21 },
}));
