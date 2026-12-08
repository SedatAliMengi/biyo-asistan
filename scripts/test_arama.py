"""Arama karşılaştırması (API'ye gitmez, kredi harcamaz).

Günlük dille sorulmuş 40 soruda, cevabı içeren bir parçanın ilk sonuçlar arasında olup olmadığına bakar:
Soru listesi ve isabet ölçütü buradadır; ölçümü scripts/test_arama_claude.py çalıştırır.
"""
from __future__ import annotations

from rag import _FOLD, tr_lower

# (soru, [seçenekler]); bir seçenekteki bütün terimler aynı parçada geçiyorsa o parça cevabı içeriyor sayılır
CASES = [
    ("hücrenin enerji santrali hangi organeldir", [("mitokondri", "atp")]),
    ("bitkiler güneş ışığıyla besin üretmeyi hücrenin neresinde yapar", [("kloroplast", "fotosentez")]),
    ("kanın pıhtılaşmasını sağlayan hücre parçacıkları", [("trombosit",), ("kan pulcuk",)]),
    ("kalıtımı ilk kez bezelyelerle inceleyen bilim insanı", [("mendel", "bezelye")]),
    ("DNA kopyalanırken parçaları birbirine yapıştıran enzim", [("ligaz",)]),
    ("DNA sarmalını açan enzim", [("helikaz",)]),
    ("şeker hastalığında eksik olan hormon", [("insülin", "diyabet"), ("insülin", "şeker hastalığı")]),
    ("böbreğin süzme yapan en küçük birimi", [("nefron",)]),
    ("sinir hücreleri arasındaki boşlukta iletimi sağlayan kimyasallar", [("nörotransmit",), ("sinaps",)]),
    ("kalbin kanı akciğerlere gönderen odacığı", [("sağ karıncık",), ("sağ ventrikül",)]),
    ("suyun hücre zarından geçmesine ne denir", [("ozmoz",), ("osmoz",)]),
    ("enerji harcayarak maddelerin az yoğun yerden çok yoğun yere taşınması", [("aktif taşıma",)]),
    ("canlıların zamanla değişerek ortak atadan geldiğini söyleyen kişi", [("darwin",)]),
    ("protein üretiminin yapıldığı organel", [("ribozom", "protein")]),
    ("mRNA'daki bilgiden protein yapılması olayı", [("translasyon",), ("protein sentez",)]),
    ("DNA'dan RNA üretilmesi", [("transkripsiyon",)]),
    ("üreme hücrelerini oluşturan bölünme", [("mayoz", "gamet")]),
    ("bağışıklıkta antikor üreten hücreler", [("b hücre", "antikor"), ("b lenfosit", "antikor"), ("plazma hücre",)]),
    ("bitkilerde suyu köklerden yukarı taşıyan doku", [("ksilem",), ("odun boru",)]),
    ("yapraklarda gaz alışverişini sağlayan açıklıklar", [("stoma",), ("gözenek",)]),
    ("oksijen yetmeyince kaslarda biriken madde", [("laktik asit",), ("laktat",)]),
    ("glikozun ikiye parçalandığı ilk solunum basamağı", [("glikoliz",)]),
    ("enzimin çalışmasını durduran maddeler", [("inhibitör",)]),
    ("üreticileri yiyerek beslenen canlılar", [("birincil tüketici",), ("otçul",), ("herbivor",)]),
    ("yağları parçalayan sindirim enzimi", [("lipaz",)]),
    ("midede proteinleri sindiren enzim", [("pepsin",)]),
    ("kanda oksijeni taşıyan protein", [("hemoglobin",)]),
    ("bitkinin ışığa doğru yönelmesi", [("fototropizma",), ("fototropizm",)]),
    ("bitkide büyümeyi ve uzamayı sağlayan hormon", [("oksin",)]),
    ("hücrede atıkları ve eskimiş organelleri parçalayan organel", [("lizozom",)]),
    ("kalıtım molekülünün yapı taşları", [("nükleotit",), ("nükleotid",)]),
    ("aynı türden canlıların bir bölgede oluşturduğu topluluk", [("popülasyon",), ("populasyon",)]),
    ("what carries amino acids to the ribosome", [("trna",), ("taşıyıcı rna",)]),
    ("fotosentzde klorofilin gorevi nedir", [("klorofil", "ışı")]),
    ("akciğerde gaz değişiminin olduğu kesecikler", [("alveol",)]),
    ("kası kemiğe bağlayan yapı", [("tendon",), ("kiriş",)]),
    ("kan şekerini yükselten hormon", [("glukagon",)]),
    ("bakterileri hasta eden virüsler", [("bakteriyofaj",), ("faj",)]),
    ("çekinik bir özelliğin görünmesi için gereken gen durumu", [("homozigot", "çekinik"), ("homozigot", "resesif")]),
    ("hücre bölünmesinde kromozomları çeken iplikler", [("iğ iplik",), ("mikrotübül", "kromozom")]),
]


def fold(s: str) -> str:
    return tr_lower(s).translate(_FOLD)


def hit(chunks: list[dict], options) -> bool:
    for c in chunks:
        t = fold(c["text"])
        if any(all(fold(term) in t for term in opt) for opt in options):
            return True
    return False
