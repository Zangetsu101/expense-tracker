import { Text, View } from 'react-native';
import { fireEvent, render, screen } from '@testing-library/react-native';
import { readElementWidth } from './native-rect';
import { TextWidthProbe, textWidthKey, useCachedTextWidths, useContainerWidth } from './text-width';

jest.mock('./native-rect', () => ({
  readElementWidth: jest.fn(),
}));

const mockedReadElementWidth = jest.mocked(readElementWidth);

beforeEach(() => {
  mockedReadElementWidth.mockReset();
});

function ProbeHarness({
  labels,
  readLabels = labels,
  fontScale = 1,
  onRender,
}: {
  labels: string[];
  readLabels?: string[];
  fontScale?: number;
  onRender?: () => void;
}) {
  onRender?.();
  const cached = useCachedTextWidths();
  const { containerRef, onLayout, width } = useContainerWidth();
  return (
    <View ref={containerRef} testID="container" onLayout={onLayout}>
      <TextWidthProbe labels={labels} fontScale={fontScale} textStyle={{ lineHeight: 20 }} />
      <Text>{`container:${width ?? 'none'}`}</Text>
      {readLabels.map((label) => (
        <Text
          key={label}
        >{`${label}:${cached.get(textWidthKey(fontScale, label)) ?? 'missing'}`}</Text>
      ))}
    </View>
  );
}

function textOf(node: unknown) {
  const host = node as { props?: { children?: unknown } } | null;
  return typeof host?.props?.children === 'string' ? host.props.children : undefined;
}

test('measures container width, rounds probe widths up, separates fontScale entries, and ignores non-positive values', async () => {
  mockedReadElementWidth.mockImplementation((node) => {
    const label = textOf(node);
    if (label === 'Zero') return 0;
    if (label === 'Alpha') return 41.2;
    return 320;
  });

  await render(<ProbeHarness labels={['Alpha', 'Zero']} fontScale={1} />);
  expect(screen.getByText('container:320')).toBeOnTheScreen();
  expect(screen.getByText('Alpha:42')).toBeOnTheScreen();
  expect(screen.getByText('Zero:missing')).toBeOnTheScreen();

  mockedReadElementWidth.mockImplementation((node) => {
    if (textOf(node) === 'Alpha') return 62.1;
    return 320;
  });
  await screen.rerender(<ProbeHarness labels={['Alpha']} fontScale={1.5} />);
  expect(screen.getByText('Alpha:63')).toBeOnTheScreen();

  await screen.rerender(<ProbeHarness labels={[]} readLabels={['Alpha']} fontScale={1} />);
  expect(screen.getByText('Alpha:42')).toBeOnTheScreen();

  await fireEvent.layout(screen.getByTestId('container'), {
    x: 0,
    y: 0,
    width: 0,
    height: 40,
  });
  expect(screen.getByText('container:320')).toBeOnTheScreen();

  await fireEvent.layout(screen.getByTestId('container'), {
    x: 0,
    y: 0,
    width: 280,
    height: 40,
  });
  expect(screen.getByText('container:280')).toBeOnTheScreen();
});

test('keeps container width unset when mount measurement is missing or non-positive until onLayout reports positive width', async () => {
  mockedReadElementWidth.mockReturnValue(0);
  await render(<ProbeHarness labels={[]} />);
  expect(screen.getByText('container:none')).toBeOnTheScreen();

  await fireEvent.layout(screen.getByTestId('container'), {
    x: 0,
    y: 0,
    width: 240,
    height: 40,
  });
  expect(screen.getByText('container:240')).toBeOnTheScreen();
});

test('does not trigger extra renders when measured widths are unchanged and hides probes from accessibility', async () => {
  mockedReadElementWidth.mockImplementation((node) => (textOf(node) ? 50 : 300));

  const onRender = jest.fn();
  await render(<ProbeHarness labels={['Beta']} fontScale={1} onRender={onRender} />);
  expect(screen.queryByText('Beta')).toBeNull();
  const rendersAfterFirstMeasure = onRender.mock.calls.length;

  await screen.rerender(<ProbeHarness labels={['Beta']} fontScale={1} onRender={onRender} />);
  expect(onRender).toHaveBeenCalledTimes(rendersAfterFirstMeasure + 1);

  await screen.rerender(<ProbeHarness labels={[]} fontScale={1} onRender={onRender} />);
  expect(screen.queryByText('Beta', { includeHiddenElements: true })).toBeNull();
});
