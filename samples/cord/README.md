# Ten receipts from CORD v2

The photographs come from [CORD v2](https://huggingface.co/datasets/naver-clova-ix/cord-v2)
(Consolidated Receipt Dataset, Clova AI, NAVER), by Seunghyun Park, Seung Shin, Bado Lee, Junyeop
Lee, Jaeheung Surh, Minjoon Seo and Hwalsuk Lee, "CORD: A Consolidated Receipt Dataset for
Post-OCR Parsing", 2019. Licence: [CC BY 4.0](https://creativecommons.org/licenses/by/4.0/).

All ten are from the validation split. Changes: the photographs were made smaller and saved again as
JPEG. The JSON files were written by receipt-quorum, from the readings of three programs, and
contain their mistakes on purpose.

`truth.jsonl` holds the labels of the same ten receipts from CORD, turned into the field names used
here. The application never reads it. The tests and the measurements do.
