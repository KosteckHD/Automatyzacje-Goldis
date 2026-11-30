"""Customer-facing descriptions for dictionary decisions, including older snapshots."""


def display_reason(value):
    if not isinstance(value, str):
        return value
    descriptions = {
        'Klient zadeklarował, że nie oferuje tego produktu': 'Brak stawki prowizji dla tej osoby i produktu w słowniku.',
        'Klient nie rozpoznał kodu / produktu': 'Nie udało się ustalić stawki dla tego kodu lub produktu.',
        'Klient nie podał zdefiniowanej stawki': 'Brak określonej stawki prowizji dla tej osoby i produktu.',
        'Brak stawki w słowniku klienta': 'Brak stawki prowizji dla tej osoby i produktu w słowniku.',
        'Stawka ustalana indywidualnie; brak jednej wartości': 'Stawka ustalana indywidualnie; wymaga sprawdzenia.',
    }
    for prefix, description in descriptions.items():
        if value.startswith(prefix) and 'Rozliczenie pozostaje w audycie.' in value:
            return description
    return value
