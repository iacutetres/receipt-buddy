from __future__ import annotations

import re
import unicodedata
from dataclasses import dataclass
from functools import lru_cache
from typing import Iterable

from sqlalchemy import func
from sqlalchemy.orm import Session

from ..models import Category, Subcategory


@dataclass(slots=True)
class CategorySuggestion:
    category_name: str | None
    subcategory_name: str | None
    confidence: float


@dataclass(slots=True)
class ResolvedCategorySuggestion:
    category_id: int | None
    subcategory_id: int | None
    confidence: float


@dataclass(frozen=True, slots=True)
class CategorizationRule:
    keywords: tuple[str, ...]
    category_name: str
    subcategory_name: str | None
    confidence: float


RULES: tuple[CategorizationRule, ...] = (
    CategorizationRule(("huevo",), "Lácteos y huevos", "huevos", 0.96),
    CategorizationRule(
        (
            "leche",
            "lacteo",
            "lact",
            "yogur",
            "yogurt",
            "bebida almendras",
            "yogomix",
            "bifidus",
            "danonino",
            "natilla",
            "queso",
            "kefir",
            "mantequilla",
            "nata",
            "emmental",
            "grana",
            "padano",
            "burrata",
            "cabra",
            "desnat",
            "griego",
            "cremoso",
            "mozzarella",
            "requeson",
            "burgos",
            "alpro",
            "soja",
            "bif",
            "yog",
            "camembert",
            "oveja",
            "rallado",
            "recue",
        ),
        "Lácteos y huevos",
        None,
        0.90,
    ),
    CategorizationRule(
        (
            "pollo",
            "pavo",
            "filete",
            "carne",
            "ternera",
            "cerdo",
            "hamburguesa",
            "lomo",
            "costilla",
            "solomillo",
            "carrillada",
            "osobuco",
            "contramuslo",
            "pechuga",
            "chuleta",
            "cebo",
            "vacuno",
            "burger",
            "picada",
            "paleta",
            "cocido",
            "puchero",
            "espinazo",
            "carcasa",
            "manos",
            "muslo",
            "trasero",
            "fami",
            "alas",
            "teruel",
        ),
        "Carne y pescado",
        "carne",
        0.90,
    ),
    CategorizationRule(
        (
            "fiambre",
            "jamon",
            "mortadela",
            "chorizo",
            "morcilla",
            "fuet",
            "longaniza",
            "bacon",
            "lonchas",
            "salchichon",
            "sobrasada",
            "pate",
            "chopped",
            "pechuga pavo",
        ),
        "Carne y pescado",
        "fiambre",
        0.92,
    ),
    CategorizationRule(
        (
            "atun",
            "salmon",
            "merluza",
            "pescado",
            "bacalao",
            "sardina",
            "emperador",
            "boqueron",
            "langostino",
            "marisco",
            "mariscos",
            "gamba",
            "poton",
            "melva",
            "calamar",
            "mar",
            "bonito",
            "mejillon",
            "mej",
            "mer",
        ),
        "Carne y pescado",
        "pescado",
        0.90,
    ),
    CategorizationRule(("limonada", "refresco", "cola", "isotonica", "tonica", "sprite", "tinto verano"), "Bebidas", "refrescos", 0.92),
    CategorizationRule(("zumo", "jugo", "nectar", "te mango"), "Bebidas", "zumos", 0.92),
    CategorizationRule(("vino", "cava", "cerveza", "verdejo", "chardonay", "chardonnay", "ron", "anejo", "whisky", "ginebra"), "Bebidas", "alcohol", 0.92),
    CategorizationRule(("agua", "bronchales", "bezoya", "cortes", "horchata", "hielo"), "Bebidas", "agua", 0.92),
    CategorizationRule(("cafe", "cortado", "descafeinado", "capsulas"), "Bebidas", "cafe", 0.90),
    CategorizationRule(
        (
            "manzana",
            "pera",
            "platano",
            "banana",
            "naranja",
            "mandarina",
            "limon",
            "uva",
            "sandia",
            "melon",
            "freson",
            "arandano",
            "kiwi",
            "cereza",
            "albaricoque",
            "aceituna",
            "picadedos",
            "banderillas",
            "fruta",
            "kaki",
            "castana",
            "manz",
            "pina",
        ),
        "Fruta y verdura",
        "fruta",
        0.90,
    ),
    CategorizationRule(
        (
            "tomate",
            "lechuga",
            "cebolla",
            "patata",
            "zanahoria",
            "pepino",
            "calabacin",
            "brocoli",
            "coliflor",
            "puerro",
            "canonigos",
            "champinon",
            "judia",
            "guisante",
            "calabaza",
            "alcachofa",
            "pimiento",
            "iceberg",
            "endibia",
            "tom",
            "habita",
            "rucula",
            "ens",
            "verdura",
            "batata",
            "nabicol",
            "romana",
        ),
        "Fruta y verdura",
        "verdura",
        0.90,
    ),
    CategorizationRule(("integral",), "Pan y cereales", "integral", 0.92),
    CategorizationRule(("pan", "barra", "molde", "bocadillo", "baguette", "chapata", "croissant", "farton", "palmerita", "picatoste", "grissini", "biscotte", "picos", "tostas", "pulguitas", "napolitana", "churros", "hojaldre", "trenza", "rosq"), "Pan y cereales", "pan", 0.90),
    CategorizationRule(("arroz", "pasta", "espagueti", "spaghetti", "macarron", "fideo", "cereal", "avena", "harina", "penne", "linguine", "helices", "pajaritas", "estrellas", "trottole"), "Pan y cereales", None, 0.88),
    CategorizationRule(("semi mezcla",), "Lácteos y huevos", None, 0.90),
    CategorizationRule(("galleta", "choco", "chocolate", "snack", "patatas", "nachos", "gominola", "caramelo", "bombon", "cookie", "regaliz", "cuquitos", "pringles", "huesitos", "xuxes", "tiburon", "fresi", "cocktail", "rega", "palito", "frutos secos", "barrita", "barritas", "bizcocho", "berlina", "marias", "turron", "tiramisu", "golosinas", "chicle", "barquillo", "barquillos", "tubitos", "conos", "oreo", "popitos", "pica", "bombitas", "balls", "binkies", "fritas", "gall", "dulces", "pastel", "carrot cake", "pat classicas", "red barbacoa"), "Snacks y dulces", None, 0.90),
    CategorizationRule(("bebida", "infusion", "te", "kombucha"), "Bebidas", None, 0.88),
    CategorizationRule(("pizza", "lasana", "preparado", "croqueta", "empanadilla", "plato listo", "listo para comer", "guacamole", "gazpacho", "tortilla", "pisto", "fajitas", "pincho", "bocados"), "Comida preparada", None, 0.87),
    CategorizationRule(
        (
            "detergente",
            "lejia",
            "limpia",
            "fregasuelos",
            "friegasuelos",
            "friegasuelo",
            "lavavajillas",
            "suavizante",
            "higienico",
            "rollo hogar",
            "servil",
            "toall",
            "bolsa plastico",
            "ambientador",
            "amoniaco",
            "amb spray",
            "amb coche",
            "colgador wc",
            "bloc wc",
            "cierra facil",
            "desincrustante",
            "percarbonato",
            "guante",
            "multiusos",
            "quitagrasa",
            "insecticida",
            "papel aluminio",
            "friegasue",
            "perfumador",
            "difusor",
            "fregona",
            "escoba",
            "film transparente",
            "papel vegetal",
            "fosforos",
            "palillos",
            "plato",
            "bayeta",
            "atrapapolvo",
            "insectic",
            "escurre",
            "det blanca",
            "recambio liquido",
            "palo antideslizante",
            "vela",
            "antipo",
            "spray anti",
            "spray secret",
        ),
        "Limpieza y hogar",
        None,
        0.90,
    ),
    CategorizationRule(("gel", "champu", "pasta dientes", "desodorante", "jabon", "cepillo dental", "dentifric", "desmaq", "serum", "mask", "rexona", "interdental", "enjuague", "body", "lips", "oral b", "blanqueante", "acetona", "quitaesmalte", "laca", "locion", "depil", "sombra", "corrector", "cera facial", "solar facial", "aposit", "toa bebe", "desod", "edp", "esponja bebe", "endurecedor", "gotas secantes", "deo", "cepillo", "discos desm", "axe", "ojos", "colorcor", "magic pen", "crema pies", "urea"), "Higiene personal", None, 0.88),
    CategorizationRule(("aceite", "salsa", "conserva", "legumbre", "garbanzo", "lenteja", "alubia", "vinagre", "sal", "azucar", "ketchup", "miel", "caldo", "bechamel", "sazonador", "ajo", "albahaca", "eritritol", "sacarina", "colorante", "nesquik", "nocilla", "allioli", "maiz dulce", "bicarbonato", "anis", "vainilla", "cacao", "almibar", "pepinillo", "escabeche", "pate", "oliv", "jengibre", "sopa", "topping", "palmito", "ximenez", "hierbas provenzal", "habas", "nuez"), "Despensa básica", None, 0.90),
    CategorizationRule(("congelado", "congelada", "ultracongelado", "cong", "helado", "stracciatella"), "Congelados", None, 0.92),
)
# Para extender reglas:
# 1) Añade una nueva entrada CategorizationRule(keywords, category, subcategory, confidence)
# 2) Usa keywords en texto normalizado (sin tildes y sin puntuación)
# 3) Mantén confidence en rango 0..1 para controlar umbral de auto-asignación


def normalize_product_text(value: str) -> str:
    text = (value or "").strip().lower()
    text = unicodedata.normalize("NFKD", text)
    text = "".join(ch for ch in text if not unicodedata.combining(ch))
    text = re.sub(r"[^a-z0-9\s]", " ", text)
    text = re.sub(r"\s+", " ", text).strip()
    return text


def suggest_category(product_name: str) -> CategorySuggestion:
    normalized = normalize_product_text(product_name)
    if not normalized:
        return CategorySuggestion(category_name=None, subcategory_name=None, confidence=0.0)

    best_rule: CategorizationRule | None = None
    best_score = 0.0
    for rule in RULES:
        score = _rule_score(normalized, rule.keywords)
        if score <= 0:
            continue
        weighted_score = min(1.0, score * rule.confidence)
        if weighted_score > best_score:
            best_score = weighted_score
            best_rule = rule

    if best_rule is None:
        return CategorySuggestion(category_name=None, subcategory_name=None, confidence=0.0)

    return CategorySuggestion(
        category_name=best_rule.category_name,
        subcategory_name=best_rule.subcategory_name,
        confidence=best_score,
    )


def suggest_category_assignment(db: Session, product_name: str) -> ResolvedCategorySuggestion:
    suggestion = suggest_category(product_name)
    if suggestion.category_name is None:
        return ResolvedCategorySuggestion(category_id=None, subcategory_id=None, confidence=0.0)

    category_id, subcategory_id = _resolve_ids(
        db,
        category_name=suggestion.category_name,
        subcategory_name=suggestion.subcategory_name,
    )
    return ResolvedCategorySuggestion(
        category_id=category_id,
        subcategory_id=subcategory_id,
        confidence=suggestion.confidence,
    )


def _rule_score(text: str, keywords: Iterable[str]) -> float:
    for keyword in keywords:
        if _keyword_matches(text, keyword):
            # Regla booleana: si coincide cualquier keyword completa, score 1.0.
            return 1.0
    return 0.0


def _keyword_matches(text: str, keyword: str) -> bool:
    normalized_keyword = normalize_product_text(keyword)
    if not normalized_keyword:
        return False
    if " " in normalized_keyword:
        return f" {normalized_keyword} " in f" {text} "
    tokens = set(text.split())
    return any(normalized_keyword in token for token in tokens)


@lru_cache(maxsize=1)
def _cached_category_names() -> dict[str, str]:
    return {normalize_product_text(rule.category_name): rule.category_name for rule in RULES}


def _resolve_ids(db: Session, *, category_name: str, subcategory_name: str | None) -> tuple[int | None, int | None]:
    normalized_category = normalize_product_text(category_name)
    canonical_category = _cached_category_names().get(normalized_category, category_name)
    category = db.query(Category).filter(func.lower(Category.name) == canonical_category.lower()).first()
    if category is None:
        category = db.query(Category).filter(Category.name == canonical_category).first()
    if category is None:
        return None, None

    subcategory_id: int | None = None
    if subcategory_name:
        subcategory = (
            db.query(Subcategory)
            .filter(
                Subcategory.category_id == category.id,
                func.lower(Subcategory.name) == subcategory_name.lower(),
            )
            .first()
        )
        if subcategory:
            subcategory_id = subcategory.id
    return category.id, subcategory_id
