import bz2
import hashlib
import io
import tempfile
import unittest
from pathlib import Path
from unittest.mock import patch
from .download import download_one, file_lock
from .pipeline import connect, import_traffic, meta, parse_page, parse_traffic, resumed_traffic_lines


class Response(io.BytesIO):
    def __init__(self, body, status=206, headers=None):
        super().__init__(body)
        self.status = status
        self.headers = headers or {}


class ImporterTests(unittest.TestCase):
    def test_fast_replay_preserves_exact_record_boundaries(self):
        data = b'long-first-line\nsecond\nthird\nfinal\n'
        expected = list(enumerate(data.splitlines(keepends=True), 1))
        class TinyReader(io.BytesIO):
            def read(self, size):
                return super().read(min(size, 3))
        for reader in (io.BytesIO, TinyReader):
            for checkpoint in range(5):
                self.assertEqual(list(resumed_traffic_lines(reader(data), checkpoint)), expected[checkpoint:])
            with self.assertRaisesRegex(ValueError, 'checkpoint exceeds'):
                list(resumed_traffic_lines(reader(data), 5))

    def test_short_response_retries_from_persisted_bytes(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            source = dict(name='data', url='https://example.org/data', size=6)
            ranges = []
            def opener(url, headers):
                ranges.append(headers['Range'])
                if len(ranges) == 1:
                    return Response(b'abc', 200)
                return Response(b'def', headers={'Content-Range': 'bytes 3-5/6'})
            download_one(root, source, opener, sleep=lambda duration: None)
            self.assertEqual(ranges, ['bytes=0-', 'bytes=3-'])
            self.assertEqual((root / 'data').read_bytes(), b'abcdef')

    def test_traffic_dimensions_and_escaped_legacy_titles(self):
        self.assertEqual(parse_traffic(b'en.wikipedia "Caf\\u00e9" desktop 7 x\n'), (7, 'Café'))
        for row in [b'en.wikipedia Earth 1 spider 1 x\n', b'en.wikipedia Earth 1 desktop -1 x\n', b'invalid\n']:
            with self.assertRaises(ValueError):
                parse_traffic(row)

    def test_range_resume_and_cached_checksum(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / 'source.gz.part').write_bytes(b'abc')
            source = dict(name='source.gz', url='https://example.org/source', size=6, etag='fixed',
                          sha1=hashlib.sha1(b'abcdef').hexdigest())
            def opener(url, headers):
                self.assertEqual(headers['Range'], 'bytes=3-')
                return Response(b'def', headers={'ETag': 'fixed', 'Content-Range': 'bytes 3-5/6'})
            download_one(root, source, opener)
            self.assertEqual((root / 'source.gz').read_bytes(), b'abcdef')
            download_one(root, source, lambda *args, **kwargs: self.fail('Cache redownloaded'))
            (root / 'source.gz').write_bytes(b'abcdeg')
            with self.assertRaisesRegex(ValueError, 'checksum'):
                download_one(root, source, opener)

    def test_refused_resume_and_changed_source_keep_partial(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            partial = root / 'data.part'
            partial.write_bytes(b'abc')
            source = dict(name='data', url='https://example.org/data', size=6, etag='old')
            for response in [Response(b'def', 200), Response(b'def', headers={'ETag': 'new', 'Content-Range': 'bytes 3-5/6'})]:
                with self.assertRaises(ValueError):
                    download_one(root, source, lambda *args, **kwargs: response)
                self.assertEqual(partial.read_bytes(), b'abc')

    def test_lock_prevents_two_writers(self):
        with tempfile.TemporaryDirectory() as directory:
            lock = Path(directory) / 'lock'
            with file_lock(lock):
                with self.assertRaises(OSError):
                    with file_lock(lock):
                        self.fail('Second writer acquired lock')

    def test_page_eligibility_and_escaping(self):
        def row(namespace=0, redirect=0, size=800, title=b"Earth"):
            return b"(1," + str(namespace).encode() + b",'" + title + b"'," + str(redirect).encode() + b",0,0.1,'20261001',NULL,1," + str(size).encode() + b",'wikitext',NULL),\n"
        self.assertEqual(parse_page(row(title=b"John\\'s,_world")), (1, "John's,_world", 800))
        for value in [row(namespace=1), row(redirect=1), row(size=499), row(title=b'Main_Page')]:
            self.assertIsNone(parse_page(value))
        with self.assertRaises(ValueError):
            parse_page(b'(truncated')

    def test_traffic_resume_does_not_double_count(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            source = {'name': 'traffic.bz2'}
            content = b'de.wikipedia Earth 1 desktop 99 x\nen.wikipedia Earth 1 desktop 10 x\nen.wikipedia Earth 1 mobile-web 20 x\nen.wikipedia Earth 1 mobile-app 3 x\nes.wikipedia Earth 1 desktop 9 x\n'
            (root / source['name']).write_bytes(bz2.compress(content))
            db = connect(root)
            db.execute("INSERT INTO articles VALUES (1,'Earth',800,0)")
            db.commit()
            original = parse_traffic
            calls = 0
            def interrupted(line):
                nonlocal calls
                calls += 1
                if calls == 3:
                    raise OSError('Simulated interruption')
                return original(line)
            with patch('catalogue_index.pipeline.TRAFFIC_BATCH_SIZE', 2), patch('catalogue_index.pipeline.parse_traffic', interrupted):
                with self.assertRaises(OSError):
                    import_traffic(db, root, source)
            self.assertEqual(db.execute('SELECT views FROM articles').fetchone()[0], 30)
            db.close()
            db = connect(root)
            import_traffic(db, root, source)
            import_traffic(db, root, source)
            self.assertEqual(db.execute('SELECT views FROM articles').fetchone()[0], 33)
            self.assertTrue(meta(db, 'traffic_complete'))
            db.close()

    def test_missing_complete_english_section_fails(self):
        with tempfile.TemporaryDirectory() as directory:
            root = Path(directory)
            (root / 'traffic.bz2').write_bytes(bz2.compress(b'en.wikipedia Earth 1 desktop 10 x\n'))
            db = connect(root)
            with self.assertRaisesRegex(ValueError, 'complete English'):
                import_traffic(db, root, {'name': 'traffic.bz2'})
            self.assertFalse(meta(db, 'traffic_complete', False))
            db.close()


if __name__ == '__main__':
    unittest.main()
