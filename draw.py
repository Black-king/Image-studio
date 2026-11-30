import os

from openai import OpenAI


client = OpenAI(
    api_key=os.environ["OPENAI_API_KEY"],
    base_url=os.environ.get("OPENAI_BASE_URL", "https://api.openai.com/v1"),
)

result = client.images.generate(
    model="gpt-image-2.5-sunburst",
    prompt="一只戴着宇航员头盔的橘猫，坐在月球表面",
    size="1024x1024",
)

print(result.data[0].b64_json)
